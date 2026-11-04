"""Build user-facing links and paths for the source files shown in Polder.

Browsers block https-to-file: navigation by default, so besides a clickable ``file://`` URI we
always expose the plain path (pasting it into a file manager always works). The optional
drive-to-UNC mapping rewrites per-user drive letters (such as ``S:``) into server paths that
work for colleagues and service accounts.
"""

from pathlib import PureWindowsPath

from polder_agent_filesystem.config import LinksConfig


def apply_drive_mapping(abspath: str, links: LinksConfig) -> str:
    """Rewrite a drive-letter prefix to its UNC equivalent when mapped."""
    for drive, unc in links.drive_to_unc.items():
        prefix = drive.rstrip("\\/")
        if abspath.upper().startswith(prefix.upper()):
            return unc.rstrip("\\/") + abspath[len(prefix) :]
    return abspath


def build_file_url(abspath: str, links: LinksConfig) -> str:
    """Build the URL for a hit according to the configured link style."""
    mapped = apply_drive_mapping(abspath, links)
    if links.style == "drive":
        return abspath
    if links.style == "unc":
        return mapped
    # file-uri (default): RFC 8089, which handles spaces and diacritics through
    # percent-encoding.
    if _is_windows_path(mapped):
        return PureWindowsPath(mapped).as_uri()
    return "file://" + mapped.replace("\\", "/")


def display_path(abspath: str, links: LinksConfig) -> str:
    """Human-readable path shown next to the link (the copy-paste target)."""
    return apply_drive_mapping(abspath, links)


def _is_windows_path(path: str) -> bool:
    return (len(path) >= 2 and path[1] == ":") or path.startswith("\\\\")
