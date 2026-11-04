"""Build user-facing links and paths for the source files shown in Polder.

Browsers block https-to-file: navigation by default, so besides a clickable ``file://`` URI we
always expose the plain path (pasting it into a file manager always works). Two optional
mappings rewrite the path users see: ``drive_to_unc`` turns per-user drive letters (such as
``S:``) into share paths, and ``path_map`` turns any server-side prefix (such as
``/srv/shares/finance``) into the share path users know, so the server's own directory layout is
never shown.
"""

from urllib.parse import quote

from polder_agent_filesystem.config import LinksConfig


def apply_drive_mapping(abspath: str, links: LinksConfig) -> str:
    """Rewrite the longest configured prefix (``path_map`` or ``drive_to_unc``) when mapped.

    Windows-style prefixes (drive letters, UNC paths) match case-insensitively, POSIX prefixes
    case-sensitively, and a prefix only matches at a path-separator boundary.
    """
    mappings = {**links.drive_to_unc, **links.path_map}
    for source in sorted(mappings, key=len, reverse=True):
        prefix = source.rstrip("\\/")
        if not prefix:
            continue
        windows = _is_windows_path(prefix)
        head = abspath[: len(prefix)]
        if (head.upper() == prefix.upper()) if windows else (head == prefix):
            rest = abspath[len(prefix) :]
            if rest and rest[0] not in "\\/":
                continue  # "/srv/data" must not match "/srv/database"
            target = mappings[source].rstrip("\\/")
            # The rest of the path follows the target's separator style.
            rest = rest.replace("/", "\\") if _is_windows_path(target) else rest.replace("\\", "/")
            return target + rest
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
        return _windows_path_to_uri(mapped)
    return "file://" + mapped.replace("\\", "/")


def display_path(abspath: str, links: LinksConfig) -> str:
    """Human-readable path shown next to the link (the copy-paste target)."""
    return apply_drive_mapping(abspath, links)


def _is_windows_path(path: str) -> bool:
    return (len(path) >= 2 and path[1] == ":") or path.startswith("\\\\")


def _windows_path_to_uri(path: str) -> str:
    """RFC 8089 URI for a drive or UNC path (``pathlib``'s ``as_uri`` is deprecated for it)."""
    parts = path.replace("\\", "/")
    if parts.startswith("//"):  # UNC: //server/share/rest -> file://server/share/rest
        host, _, rest = parts[2:].partition("/")
        return f"file://{host}/{quote(rest)}"
    return f"file:///{parts[:2]}{quote(parts[2:])}"  # drive: C:/x -> file:///C:/x
