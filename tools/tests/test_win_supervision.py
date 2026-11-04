"""Tests for run-all's process supervision.

Covers the failure where run-all died and its services lived on, holding their ports:

* win_supervision: kill-on-close job object and console-event names;
* run-all: port-busy warning and crash diagnostics.

The job-object tests run on Windows only and never put the pytest process itself into
a job: they create a job, place a throw-away child in it and close the handle.

    uv run pytest tools/tests/test_win_supervision.py -q
"""

from __future__ import annotations

import importlib.util
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

TOOLS_DIR = Path(__file__).resolve().parent.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import win_supervision  # noqa: E402


def _load_run_all():
    # The file name has a hyphen, so a plain import cannot reach it. Reuse the module
    # when another test file already loaded it, so all tests share one module state.
    if "run_all" in sys.modules:
        return sys.modules["run_all"]
    spec = importlib.util.spec_from_file_location("run_all", TOOLS_DIR / "run-all.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


run_all = _load_run_all()

windows_only = pytest.mark.skipif(not win_supervision.IS_WINDOWS, reason="Windows job objects")


# ---------------------------------------------------------------------------
# win_supervision
# ---------------------------------------------------------------------------


def test_console_event_names_cover_the_events_that_end_a_console_process():
    assert win_supervision.console_event_name(0) == "CTRL_C"
    assert win_supervision.console_event_name(1) == "CTRL_BREAK"
    assert win_supervision.console_event_name(2) == "CTRL_CLOSE"
    assert win_supervision.console_event_name(5) == "LOGOFF"
    assert win_supervision.console_event_name(6) == "SHUTDOWN"
    assert win_supervision.console_event_name(42) == "event 42"


def test_everything_is_a_reported_no_op_off_windows(monkeypatch):
    monkeypatch.setattr(win_supervision, "IS_WINDOWS", False)
    monkeypatch.setattr(win_supervision, "_job_handle", None)
    monkeypatch.setattr(win_supervision, "_console_handler", None)

    assert win_supervision.create_kill_on_close_job() == (None, "Windows only")
    assert win_supervision.enable_kill_on_close_job() == (False, "Windows only")
    assert win_supervision.install_console_event_logger(lambda _: None) == (
        False,
        "Windows only",
    )


@windows_only
def test_the_job_is_created_with_kill_on_close():
    handle, reason = win_supervision.create_kill_on_close_job()
    assert handle, reason
    try:
        flags = win_supervision.job_limit_flags(handle)
        assert flags & win_supervision.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    finally:
        win_supervision.close_handle(handle)


@windows_only
def test_closing_the_job_kills_its_members():
    # The incident: run-all died and its services lived on. In a kill-on-close
    # job the last handle closing (run-all dying) must take the member with it.
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
    handle, reason = win_supervision.create_kill_on_close_job()
    assert handle, reason
    try:
        ok, why = win_supervision.assign_pid_to_job(handle, child.pid)
        assert ok, why
        assert child.poll() is None
    finally:
        win_supervision.close_handle(handle)
    try:
        child.wait(timeout=10)
    finally:
        if child.poll() is None:
            child.kill()
    assert child.returncode is not None


@windows_only
def test_grandchildren_inherit_the_job():
    # pnpm/cmd wrappers spawn the real service one level deeper; those
    # grandchildren must die too, which a PID file could not guarantee.
    # The parent waits for a line on stdin, so it is in the job before it
    # spawns the grandchild.
    code = (
        "import subprocess, sys, time;"
        "sys.stdin.readline();"
        "p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)']);"
        "print(p.pid, flush=True); time.sleep(120)"
    )
    handle, reason = win_supervision.create_kill_on_close_job()
    assert handle, reason
    parent = subprocess.Popen(
        [sys.executable, "-c", code],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    grandchild_pid = None
    try:
        ok, why = win_supervision.assign_pid_to_job(handle, parent.pid)
        assert ok, why
        parent.stdin.write("go\n")
        parent.stdin.flush()
        grandchild_pid = int(parent.stdout.readline().strip())
        assert _alive(grandchild_pid)
    finally:
        win_supervision.close_handle(handle)
    parent.wait(timeout=10)
    deadline = time.monotonic() + 10
    while _alive(grandchild_pid) and time.monotonic() < deadline:
        time.sleep(0.1)
    assert not _alive(grandchild_pid)


def _alive(pid: int) -> bool:
    out = subprocess.run(
        ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
        capture_output=True,
        text=True,
    ).stdout
    return str(pid) in out


# ---------------------------------------------------------------------------
# run-all: busy ports and diagnostics
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("spec", "port"),
    [
        ({"type": "llama-server", "port": 8005}, 8005),
        ({"type": "uv", "port": 7777}, 7777),
        ({"type": "uv", "args": ["--host", "127.0.0.1", "--port", "8888"]}, 8888),
        ({"type": "pnpm", "args": ["start"]}, None),
        ({"type": "uv", "args": ["--port"]}, None),
        ({"type": "llama-server", "port": "none"}, None),
    ],
)
def test_service_port_reads_port_or_the_port_flag(spec, port):
    assert run_all.service_port(spec) == port


def test_a_service_whose_port_already_answers_is_reported(capsys):
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        server.listen()
        port = server.getsockname()[1]
        services = [
            ("busy", {"type": "llama-server", "port": port}),
            ("free", {"type": "llama-server", "port": _free_port()}),
            (
                "own-check",
                {"type": "ollama", "port": port, "skip_if_listening": f"127.0.0.1:{port}"},
            ),
        ]

        busy = run_all.warn_busy_ports(services)

    assert busy == ["busy"]
    assert f"port {port} is already in use" in capsys.readouterr().err


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_console_events_other_than_ctrl_c_become_the_stop_reason(monkeypatch, capsys):
    monkeypatch.setattr(run_all, "_stop_reason", "")
    run_all._report_console_event("CTRL_C")
    assert run_all._stop_reason == ""

    run_all._report_console_event("CTRL_BREAK")
    assert run_all._stop_reason == "console event CTRL_BREAK"
    assert "console event received: CTRL_BREAK" in capsys.readouterr().out


def test_crash_diagnostics_open_the_fault_log_next_to_the_daily_log(tmp_path, monkeypatch):
    calls = {}
    monkeypatch.setattr(run_all.faulthandler, "enable", lambda **kw: calls.update(kw))
    monkeypatch.setattr(run_all, "install_console_event_logger", lambda log: (True, ""))
    sink = run_all.DailyFileSink(run_all.SinkConfig(directory=tmp_path, file_prefix="run-all"))
    try:
        run_all.enable_crash_diagnostics(sink)
        assert calls["all_threads"] is True
        assert Path(calls["file"].name) == tmp_path / run_all.FAULT_LOG_NAME
    finally:
        if run_all._fault_file is not None:
            run_all._fault_file.close()
            monkeypatch.setattr(run_all, "_fault_file", None)


def test_the_fault_log_is_never_pruned_as_a_daily_log(tmp_path):
    (tmp_path / run_all.FAULT_LOG_NAME).write_text("x", encoding="utf-8")
    sink = run_all.DailyFileSink(
        run_all.SinkConfig(directory=tmp_path, file_prefix="run-all", retention_days=1),
    )
    sink.write("line")
    assert (tmp_path / run_all.FAULT_LOG_NAME).exists()
