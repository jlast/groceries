import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import call, patch

spec = importlib.util.spec_from_file_location("jumbo_connect", Path(__file__).with_name("jumbo-connect.py"))
connect = importlib.util.module_from_spec(spec)
spec.loader.exec_module(connect)


class SessionImportTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.base = Path(self.directory.name)
        self.token = "fresh-example-token-for-offline-tests"

    @patch.object(connect.os, "chown")
    @patch.object(connect.subprocess, "run")
    def test_import_stops_owner_and_saves_private_credentials_without_command_arguments(self, run, chown):
        connect.install_session(self.base, self.token)
        target = self.base / "jumbo" / "tokens.json"
        self.assertEqual(json.loads(target.read_text()), {"access_token": "", "refresh_token": self.token})
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)
        self.assertIn(call(target.parent, 1000, 1000), chown.call_args_list)
        self.assertEqual([entry.args[0] for entry in run.call_args_list], [
            ["docker", "stop", "--time", "60", "weektable-jumbo"],
            ["docker", "start", "weektable-jumbo"],
        ])

    @patch.object(connect.os, "chown")
    @patch.object(connect.subprocess, "run")
    def test_replaying_bootstrap_cannot_overwrite_a_rotated_token(self, run, chown):
        connect.install_session(self.base, self.token)
        target = self.base / "jumbo" / "tokens.json"
        target.write_text(json.dumps({"access_token": "current-access", "refresh_token": "rotated-refresh"}))
        run.reset_mock()
        with self.assertRaisesRegex(ValueError, "al geïmporteerd"):
            connect.install_session(self.base, self.token)
        self.assertEqual(json.loads(target.read_text())["refresh_token"], "rotated-refresh")
        run.assert_not_called()

    @patch.object(connect.os, "chown")
    @patch.object(connect.subprocess, "run")
    def test_failed_stop_keeps_the_existing_session(self, run, chown):
        target = self.base / "jumbo" / "tokens.json"
        target.parent.mkdir()
        target.write_text('{"refresh_token":"existing-session"}')
        run.side_effect = subprocess.CalledProcessError(1, "docker")
        with self.assertRaises(subprocess.CalledProcessError):
            connect.install_session(self.base, self.token)
        self.assertEqual(json.loads(target.read_text())["refresh_token"], "existing-session")
        self.assertFalse((self.base / "jumbo-bootstrap.sha256").exists())

    @patch.object(connect.os, "chown")
    @patch.object(connect.subprocess, "run")
    def test_failed_atomic_write_restarts_owner_and_preserves_old_session(self, run, chown):
        target = self.base / "jumbo" / "tokens.json"
        target.parent.mkdir()
        target.write_text('{"refresh_token":"existing-session"}')
        with patch.object(connect.os, "replace", side_effect=OSError("Write failed")):
            with self.assertRaises(OSError):
                connect.install_session(self.base, self.token)
        self.assertEqual(json.loads(target.read_text())["refresh_token"], "existing-session")
        self.assertEqual(list(target.parent.iterdir()), [target])
        self.assertEqual(run.call_args.args[0], ["docker", "start", "weektable-jumbo"])


if __name__ == "__main__":
    unittest.main()
