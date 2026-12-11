"""Import a fresh local Jumbo login through an interactive Session Manager terminal."""
import fcntl
import getpass
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile


def normalize_token(value):
    value = value.strip()
    if value.startswith("JUMBO_REFRESH_TOKEN="):
        value = value.split("=", 1)[1].strip()
    value = value.strip("\"'")
    if len(value) < 20 or any(character.isspace() for character in value):
        raise ValueError("Ongeldige sessiesleutel. Gebruik de waarde van JUMBO_REFRESH_TOKEN uit de lokale login.")
    return value


def install_session(base, token):
    fingerprint = hashlib.sha256(token.encode()).hexdigest()
    marker = base / "jumbo-bootstrap.sha256"
    if marker.exists() and marker.read_text().strip() == fingerprint:
        raise ValueError("Deze sessiesleutel is al geïmporteerd. Log lokaal opnieuw in voor een nieuwe sleutel.")
    directory = base / "jumbo"
    directory.mkdir(mode=0o700, exist_ok=True)
    os.chown(directory, 1000, 1000)
    os.chmod(directory, 0o700)
    # Never replace the token file while its single server owner is running.
    subprocess.run(["docker", "stop", "--time", "60", "weektable-jumbo"], check=True, stdout=subprocess.DEVNULL)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as target:
            temporary = Path(target.name)
            json.dump({"access_token": "", "refresh_token": token}, target)
        os.chown(temporary, 1000, 1000)
        os.chmod(temporary, 0o600)
        os.replace(temporary, directory / "tokens.json")
        temporary = None
        marker.write_text(fingerprint + "\n")
        os.chmod(marker, 0o600)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
        subprocess.run(["docker", "start", "weektable-jumbo"], check=True, stdout=subprocess.DEVNULL)


def main():
    if os.geteuid() != 0:
        raise SystemExit("Start met: sudo python3 /srv/weektable/connect-jumbo.py")
    os.umask(0o077)
    base = Path("/srv/weektable")
    if not os.path.ismount(base):
        raise SystemExit("De blijvende gegevensschijf is niet gekoppeld.")
    if not os.isatty(0):
        raise SystemExit("Gebruik een interactieve AWS Session Manager-terminal voor de verborgen invoer.")
    with (base / "deploy.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Er loopt een deployment of koppeling. Wacht tot die klaar is en probeer opnieuw.")
        try:
            token = normalize_token(getpass.getpass("Plak de nieuwe Jumbo-sessiesleutel en druk op Enter (invoer blijft verborgen): "))
            install_session(base, token)
        except (ValueError, EOFError, KeyboardInterrupt) as error:
            raise SystemExit(str(error) or "Koppelen afgebroken.")
    print("Jumbo-sessie opgeslagen en MCP herstart. Open Boodschappenlijst → Huidig winkelmandje bekijken om de login te controleren.")


if __name__ == "__main__":
    main()
