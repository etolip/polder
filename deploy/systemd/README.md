# systemd units

`polder-inference@.service` runs one inference tier: `llama-server` bound to loopback, with
model verification before every start and a hardened sandbox that denies all network traffic
except loopback. The instance name is the tier; its settings come from
`/etc/polder/inference-<tier>.env`.

| Instance | Port | Settings | Consumers |
|---|---|---|---|
| `polder-inference@strict` | `127.0.0.1:8005` | [`inference-strict.env`](inference-strict.env) | offline consumers: agents' `/ask`, fusion |
| `polder-inference@general` | `127.0.0.1:8006` | [`inference-general.env`](inference-general.env) | consumers that also reach the network |

Why two tiers, the full checklist, and the Windows and macOS equivalents are in
[`docs/deployment.md`](../../docs/deployment.md).

## Install

Assumes a checkout in `/opt/polder` owned by root, and a `polder` system account:

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin polder

# Python must live outside /home and /root: the unit sets ProtectHome=true.
cd /opt/polder
sudo UV_PYTHON_INSTALL_DIR=/opt/polder/runtime/python uv sync --all-packages
sudo uv run --no-sync python tools/setup-llama.py
sudo uv run --no-sync python tools/download-models.py download --only qwen3.5-4b-q4_k_m

sudo install -m 0644 deploy/systemd/polder-inference@.service /etc/systemd/system/
sudo install -d -m 0755 /etc/polder
sudo install -m 0644 deploy/systemd/inference-strict.env deploy/systemd/inference-general.env /etc/polder/
sudo systemctl daemon-reload
sudo systemctl enable --now polder-inference@strict polder-inference@general
```

Check it:

```bash
systemctl status polder-inference@strict
curl -s http://127.0.0.1:8005/health        # {"status":"ok"} once the model is loaded
journalctl -u polder-inference@strict -n 50 # startup and verification only, never prompts
```

## Notes

- **One account.** Both tiers run as `polder`. For stronger isolation between them, create one
  account per tier and set `User=`/`Group=` in a drop-in
  (`systemctl edit polder-inference@general`).
- **GPU builds.** `PrivateDevices=true` hides `/dev/dri`. For a Vulkan build, add a drop-in with
  `PrivateDevices=false` and `DeviceAllow=/dev/dri/renderD128 rw`, and add `--n-gpu-layers` to
  the command line.
- **Other paths.** If the checkout is not in `/opt/polder`, change the paths in the unit and the
  `.env` files together.
- **Verification failure.** If `download-models.py verify` fails, the unit does not start. Fix the
  model file (`download-models.py download --only <name>`); never remove the `ExecStartPre=` line.
