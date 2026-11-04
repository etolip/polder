"""Tests for polder_sdk.device.safe_cpu_threads."""

from polder_sdk import device


def test_macos_always_uses_one_thread(monkeypatch):
    monkeypatch.setattr(device, "IS_MACOS", True)
    assert device.safe_cpu_threads(0) == 1
    assert device.safe_cpu_threads(6) == 1


def test_configured_value_wins_elsewhere(monkeypatch):
    monkeypatch.setattr(device, "IS_MACOS", False)
    assert device.safe_cpu_threads(6) == 6


def test_auto_is_half_the_cores_capped_at_eight(monkeypatch):
    monkeypatch.setattr(device, "IS_MACOS", False)
    for cores, expected in [(12, 6), (32, 8), (2, 1), (1, 1), (None, 1)]:
        monkeypatch.setattr(device.os, "cpu_count", lambda c=cores: c)
        assert device.safe_cpu_threads(0) == expected, cores
