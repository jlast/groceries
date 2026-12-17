"""Send the checked-in deployment script over SSM, without SSH or secret arguments."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import time


def aws(*args):
    return json.loads(subprocess.check_output(["aws", *args, "--output", "json"], text=True))


instance = os.environ["InstanceId"]
for _ in range(60):
    info = aws("ssm", "describe-instance-information", "--filters", f"Key=InstanceIds,Values={instance}")
    if any(item["PingStatus"] == "Online" for item in info["InstanceInformationList"]):
        break
    time.sleep(10)
else:
    raise SystemExit("The server did not register with SSM. Check EC2 cloud-init logs.")

exports = "\n".join(
    f"export {name}={shlex.quote(os.environ[name])}"
    for name in ("AWS_REGION", "APP_IMAGE", "JUMBO_IMAGE", "AppSecretArn", "OriginSecretArn", "SiteUrl")
)
script = exports + "\n" + Path("deploy/ec2-deploy.sh").read_text()
helper = shlex.quote(Path("deploy/jumbo-connect.py").read_text())
script += f"\nprintf %s {helper} > /srv/weektable/connect-jumbo.py\nchmod 700 /srv/weektable/connect-jumbo.py\n"
result = aws(
    "ssm", "send-command", "--instance-ids", instance,
    "--document-name", "AWS-RunShellScript", "--comment", "Deploy Weektable",
    "--parameters", json.dumps({"commands": ["bash <<'WEEKTABLE_SCRIPT'\n" + script + "\nWEEKTABLE_SCRIPT"], "executionTimeout": ["900"]}),
)
command = result["Command"]["CommandId"]
print(f"SSM command: {command}", flush=True)
for _ in range(200):
    time.sleep(5)
    try:
        invocation = aws("ssm", "get-command-invocation", "--command-id", command, "--instance-id", instance)
    except subprocess.CalledProcessError:
        # SSM command invocations are eventually consistent.
        continue
    status = invocation["Status"]
    if status in ("Pending", "InProgress", "Delayed"):
        continue
    print(invocation.get("StandardOutputContent", ""))
    print(invocation.get("StandardErrorContent", ""))
    if status != "Success":
        raise SystemExit(f"Deployment failed: {status}. See the SSM command for details.")
    break
else:
    raise SystemExit("Timed out waiting for the deployment. Inspect the SSM command before retrying.")
