"""Tests for the daily log sink of run-all (offline; the clock is injected).

uv run pytest tools/tests/test_log_sink.py -q
"""

from __future__ import annotations

import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from log_sink import DailyFileSink, SinkConfig  # noqa: E402

CEST = timezone(timedelta(hours=2))  # Central European Summer Time
CET = timezone(timedelta(hours=1))  # Central European Time


class FakeNow:
    """Injectable wall clock returning timezone-aware datetimes."""

    def __init__(self, value: datetime) -> None:
        self.value = value

    def __call__(self) -> datetime:
        return self.value


def _sink(
    tmp_path: Path, now: FakeNow, warnings: list[str] | None = None, **kwargs
) -> DailyFileSink:
    config = SinkConfig(directory=tmp_path, **kwargs)
    return DailyFileSink(
        config, now=now, warn=(warnings.append if warnings is not None else lambda m: None)
    )


def _names(tmp_path: Path) -> list[str]:
    return sorted(p.name for p in tmp_path.iterdir())


def _lines(path: Path) -> list[str]:
    return path.read_text(encoding="utf-8").splitlines()


def test_a_line_starts_with_an_iso_timestamp_with_offset(tmp_path):
    now = FakeNow(datetime(2026, 10, 19, 6, 38, 52, tzinfo=CEST))
    sink = _sink(tmp_path, now)

    assert sink.write("[run-all] gestart") is True

    assert _lines(tmp_path / "run-all-2026-10-19.log") == [
        "2026-10-19T06:38:52+02:00 [run-all] gestart"
    ]


def test_the_default_timestamp_comes_from_the_local_clock(tmp_path):
    sink = DailyFileSink(SinkConfig(directory=tmp_path))

    sink.write("hello")

    [log] = list(tmp_path.glob("run-all-*.log"))
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2} hello", _lines(log)[0])
    assert re.fullmatch(r"run-all-\d{4}-\d{2}-\d{2}\.log", log.name)


def test_an_embedded_newline_becomes_separately_stamped_lines(tmp_path):
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST)))

    sink.write("one\ntwo")

    assert [ln.split(" ", 1)[1] for ln in _lines(tmp_path / "run-all-2026-10-19.log")] == [
        "one",
        "two",
    ]


def test_the_day_changes_on_the_first_line_after_midnight(tmp_path):
    now = FakeNow(datetime(2026, 10, 19, 23, 59, 58, tzinfo=CEST))
    sink = _sink(tmp_path, now)

    sink.write("before midnight")
    now.value = datetime(2026, 10, 20, 0, 0, 1, tzinfo=CEST)
    sink.write("after midnight")

    assert _names(tmp_path) == ["run-all-2026-10-19.log", "run-all-2026-10-20.log"]
    assert _lines(tmp_path / "run-all-2026-10-19.log")[-1].endswith("before midnight")
    assert _lines(tmp_path / "run-all-2026-10-20.log") == [
        "2026-10-20T00:00:01+02:00 after midnight"
    ]


def test_the_night_the_clocks_go_back_stays_one_file_per_local_date(tmp_path):
    """24 -> 25 Oct 2026: summer time ends at 03:00 CEST, which becomes 02:00 CET."""
    now = FakeNow(datetime(2026, 10, 24, 23, 59, 59, tzinfo=CEST))
    sink = _sink(tmp_path, now)

    sink.write("saturday")
    now.value = datetime(2026, 10, 25, 0, 0, 0, tzinfo=CEST)
    sink.write("midnight")
    now.value = datetime(2026, 10, 25, 2, 59, 59, tzinfo=CEST)  # last second of summer time
    sink.write("first 02:59")
    now.value = datetime(2026, 10, 25, 2, 0, 0, tzinfo=CET)  # the same wall hour again
    sink.write("repeated hour")
    now.value = datetime(2026, 10, 25, 23, 59, 59, tzinfo=CET)
    sink.write("late sunday")
    now.value = datetime(2026, 10, 26, 0, 0, 0, tzinfo=CET)
    sink.write("monday")

    assert _names(tmp_path) == [
        "run-all-2026-10-24.log",
        "run-all-2026-10-25.log",
        "run-all-2026-10-26.log",
    ]
    sunday = _lines(tmp_path / "run-all-2026-10-25.log")
    assert [ln.split(" ", 1)[0] for ln in sunday] == [
        "2026-10-25T00:00:00+02:00",
        "2026-10-25T02:59:59+02:00",
        "2026-10-25T02:00:00+01:00",
        "2026-10-25T23:59:59+01:00",
    ]


def test_retention_is_counted_in_dates_across_the_dst_change(tmp_path):
    """Sunday 25 Oct 2026 has 25 hours; counting hours instead of dates would be off."""
    for day in (15, 16, 17, 18):
        (tmp_path / f"run-all-2026-10-{day}.log").write_text("x", encoding="utf-8")
    now = FakeNow(datetime(2026, 10, 26, 0, 0, 5, tzinfo=CET))
    sink = _sink(tmp_path, now, retention_days=10)

    sink.write("monday")

    # today (26th) + 9 earlier days = back to and including the 17th.
    assert _names(tmp_path) == [
        "run-all-2026-10-17.log",
        "run-all-2026-10-18.log",
        "run-all-2026-10-26.log",
    ]


def test_prune_keeps_today_and_nine_earlier_days_by_the_date_in_the_name(tmp_path):
    for day in (1, 2, 20, 21, 22):
        (tmp_path / f"run-all-2026-10-{day:02d}.log").write_text("x", encoding="utf-8")
    now = FakeNow(datetime(2026, 10, 30, 10, 0, 0, tzinfo=CET))
    sink = _sink(tmp_path, now, retention_days=10)

    sink.write("today")

    # cutoff = 30 Oct - 9 days = 21 Oct: the 20th goes, the 21st stays.
    assert _names(tmp_path) == [
        "run-all-2026-10-21.log",
        "run-all-2026-10-22.log",
        "run-all-2026-10-30.log",
    ]


def test_prune_uses_the_name_not_the_modification_time(tmp_path):
    old_name_new_mtime = tmp_path / "run-all-2026-01-01.log"
    old_name_new_mtime.write_text("x", encoding="utf-8")  # mtime is "now"
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 30, 10, 0, 0, tzinfo=CET)), retention_days=10)

    sink.write("today")

    assert not old_name_new_mtime.exists()


def test_the_day_change_prunes_too(tmp_path):
    now = FakeNow(datetime(2026, 10, 10, 12, 0, 0, tzinfo=CEST))
    sink = _sink(tmp_path, now, retention_days=2)
    sink.write("day 10")
    now.value = datetime(2026, 10, 11, 12, 0, 0, tzinfo=CEST)
    sink.write("day 11")
    assert _names(tmp_path) == ["run-all-2026-10-10.log", "run-all-2026-10-11.log"]

    now.value = datetime(2026, 10, 12, 12, 0, 0, tzinfo=CEST)
    sink.write("day 12")

    assert _names(tmp_path) == ["run-all-2026-10-11.log", "run-all-2026-10-12.log"]


def test_retention_zero_never_prunes(tmp_path):
    ancient = tmp_path / "run-all-2020-01-01.log"
    ancient.write_text("x", encoding="utf-8")
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 30, 10, 0, 0, tzinfo=CET)), retention_days=0)

    sink.write("today")

    assert ancient.exists()
    assert sink.prune() == 0


def test_foreign_files_and_directories_are_never_touched(tmp_path):
    keep = [
        "run-all-boot.log",  # the installer's boot log
        "run-all.log",  # the old single log
        "run-all-2020-01-01.txt",
        "run-all-2020-1-1.log",
        "other-2020-01-01.log",
        "xrun-all-2020-01-01.log",
        "run-all-2020-01-01.log.bak",
        "run-all-2020-13-45.log",  # not a date
        "notes.md",
    ]
    for name in keep:
        (tmp_path / name).write_text("x", encoding="utf-8")
    (tmp_path / "run-all-2020-01-02.log").mkdir()  # a directory with a matching name
    nested = tmp_path / "sub"
    nested.mkdir()
    (nested / "run-all-2020-01-01.log").write_text("x", encoding="utf-8")
    victim = tmp_path / "run-all-2020-01-01.3.log"
    victim.write_text("x", encoding="utf-8")
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 30, 10, 0, 0, tzinfo=CET)), retention_days=10)

    sink.write("today")

    assert not victim.exists()
    assert all((tmp_path / name).exists() for name in keep)
    assert (tmp_path / "run-all-2020-01-02.log").is_dir()
    assert (nested / "run-all-2020-01-01.log").exists()


def test_a_custom_prefix_only_prunes_its_own_files(tmp_path):
    mine = tmp_path / "svc-2020-01-01.log"
    theirs = tmp_path / "run-all-2020-01-01.log"
    mine.write_text("x", encoding="utf-8")
    theirs.write_text("x", encoding="utf-8")
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 30, 10, 0, 0, tzinfo=CET)), file_prefix="svc")

    sink.write("today")

    assert not mine.exists()
    assert theirs.exists()
    assert (tmp_path / "svc-2026-10-30.log").exists()


def test_a_full_day_file_continues_in_a_numbered_part(tmp_path):
    now = FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST))
    sink = _sink(tmp_path, now, max_file_mb=0.0002)  # ~210 bytes
    line = "x" * 60

    for _ in range(12):
        sink.write(line)

    names = _names(tmp_path)
    assert "run-all-2026-10-19.log" in names
    assert "run-all-2026-10-19.1.log" in names
    limit = int(0.0002 * 1024 * 1024)
    for name in names:
        assert (tmp_path / name).stat().st_size <= limit
    total = sum(len(_lines(tmp_path / n)) for n in names)
    assert total == 12


def test_restarting_the_sink_continues_after_the_newest_part(tmp_path):
    now = FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST))
    first = _sink(tmp_path, now, max_file_mb=0.0002)
    for _ in range(8):
        first.write("y" * 60)
    first.close()
    before = {n: _lines(tmp_path / n) for n in _names(tmp_path)}
    assert len(before) > 2

    second = _sink(tmp_path, now, max_file_mb=0.0002)
    second.write("after restart")

    # Nothing written earlier is rewritten, and the new line is in the highest part.
    for name, lines in before.items():
        assert _lines(tmp_path / name)[: len(lines)] == lines
    highest = max(
        (p for p in tmp_path.iterdir() if re.search(r"\.\d+\.log$", p.name)),
        key=lambda p: int(re.search(r"\.(\d+)\.log$", p.name).group(1)),
    )
    assert _lines(highest)[-1].endswith("after restart")
    assert not any("after restart" in ln for ln in _lines(tmp_path / "run-all-2026-10-19.log"))


def test_max_file_mb_zero_means_no_limit(tmp_path):
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST)), max_file_mb=0)

    for _ in range(200):
        sink.write("z" * 100)

    assert _names(tmp_path) == ["run-all-2026-10-19.log"]


def test_a_write_error_is_not_fatal_and_pauses_until_the_next_day(tmp_path):
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("i am a file", encoding="utf-8")
    now = FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST))
    warnings: list[str] = []
    sink = DailyFileSink(
        SinkConfig(directory=blocker / "logs"),
        now=now,
        warn=warnings.append,
    )

    assert sink.write("one") is False
    assert sink.active is False
    assert sink.write("two") is False  # paused: no second warning
    assert len(warnings) == 1
    assert "paused" in warnings[0]

    # The next day the problem is gone and the sink tries again.
    blocker.unlink()
    now.value = datetime(2026, 10, 20, 0, 0, 1, tzinfo=CEST)
    assert sink.write("three") is True
    assert sink.active is True
    assert _lines(blocker / "logs" / "run-all-2026-10-20.log")[0].endswith("three")


def test_a_failure_while_the_file_is_open_is_not_fatal(tmp_path):
    now = FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST))
    warnings: list[str] = []
    sink = _sink(tmp_path, now, warnings)
    sink.write("fine")

    class Broken:
        def write(self, _data):
            raise OSError("disk full")

        def flush(self):
            pass

        def close(self):
            pass

    sink._fh = Broken()

    assert sink.write("lost") is False
    assert len(warnings) == 1
    assert "disk full" in warnings[0]


def test_an_old_file_that_cannot_be_removed_only_warns(tmp_path, monkeypatch):
    old = tmp_path / "run-all-2020-01-01.log"
    old.write_text("x", encoding="utf-8")
    warnings: list[str] = []

    def refuse(path):
        raise PermissionError("in use")

    monkeypatch.setattr("log_sink.os.unlink", refuse)
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 30, 10, 0, 0, tzinfo=CET)), warnings)

    assert sink.write("today") is True

    assert old.exists()
    assert len(warnings) == 1
    assert "run-all-2020-01-01.log" in warnings[0]


def test_non_ascii_text_is_written_as_utf8(tmp_path):
    sink = _sink(tmp_path, FakeNow(datetime(2026, 10, 19, 6, 0, 0, tzinfo=CEST)))

    sink.write("herstart → ok — ë")

    assert _lines(tmp_path / "run-all-2026-10-19.log")[0].endswith("herstart → ok — ë")
