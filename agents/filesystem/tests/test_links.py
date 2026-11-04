"""User-facing paths and links for file hits (polder_agent_filesystem.links)."""

from __future__ import annotations

import pytest

from polder_agent_filesystem.config import LinksConfig
from polder_agent_filesystem.links import build_file_url, display_path

SHARE = "\\\\files.example.test\\finance"
# Windows drive-letter fixtures: deliberate input for the drive mappings.
DRIVE_S = "S:\\Reports\\x.pdf"  # hygiene: allow
DRIVE_S_LOWER = "s:\\Reports\\x.pdf"  # hygiene: allow
DRIVE_C = "C:\\Reports\\Q3 plan.pdf"  # hygiene: allow


def test_without_mappings_the_server_path_is_shown():
    assert display_path("/srv/shares/finance/a.pdf", LinksConfig()) == "/srv/shares/finance/a.pdf"


def test_path_map_hides_the_server_layout():
    links = LinksConfig(path_map={"/srv/shares/finance": SHARE})
    assert display_path("/srv/shares/finance/q3/a.pdf", links) == SHARE + "\\q3\\a.pdf"


def test_longest_prefix_wins():
    links = LinksConfig(
        path_map={"/srv/shares": "\\\\files.example.test", "/srv/shares/finance": SHARE}
    )
    assert display_path("/srv/shares/finance/a.pdf", links).startswith(SHARE)
    assert display_path("/srv/shares/hr/b.pdf", links) == "\\\\files.example.test\\hr\\b.pdf"


def test_prefix_matches_only_at_a_separator():
    links = LinksConfig(path_map={"/srv/data": "\\\\files.example.test\\data"})
    assert display_path("/srv/database/x.pdf", links) == "/srv/database/x.pdf"


@pytest.mark.parametrize(("path", "expected"), [(DRIVE_S_LOWER, True), ("/S:/x", False)])
def test_drive_letters_match_case_insensitively(path, expected):
    links = LinksConfig(drive_to_unc={"S:": "\\\\files.example.test\\share"})
    assert display_path(path, links).startswith("\\\\files.example.test") is expected


def test_posix_prefixes_are_case_sensitive():
    links = LinksConfig(path_map={"/srv/Shares": SHARE})
    assert display_path("/srv/shares/a.pdf", links) == "/srv/shares/a.pdf"


def test_mapped_unc_path_becomes_a_file_uri():
    links = LinksConfig(path_map={"/srv/shares/finance": SHARE})
    assert build_file_url("/srv/shares/finance/a b.pdf", links) == (
        "file://files.example.test/finance/a%20b.pdf"
    )


def test_windows_paths_become_file_uris():
    links = LinksConfig()
    assert build_file_url(DRIVE_C, links) == "file:///C:/Reports/Q3%20plan.pdf"
    assert build_file_url("\\\\files.example.test\\hr\\x.pdf", links) == (
        "file://files.example.test/hr/x.pdf"
    )


def test_posix_target_uses_forward_slashes():
    links = LinksConfig(drive_to_unc={"S:": "/mnt/share"})
    assert display_path(DRIVE_S, links) == "/mnt/share/Reports/x.pdf"
