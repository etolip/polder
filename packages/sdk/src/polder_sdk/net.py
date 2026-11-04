"""Network guards shared by services that must never listen on a routable interface."""

from __future__ import annotations

import ipaddress


def is_loopback(host: str | None) -> bool:
    """True when ``host`` is ``localhost`` or a loopback IP address (``127.0.0.0/8``, ``::1``)."""
    if not host:
        return False
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def require_loopback(host: str, service: str) -> str:
    """Return ``host`` unchanged if it is a loopback address; raise ``ValueError`` otherwise.

    Internal services have no authentication of their own. Only the API gateway may talk to
    them, so they never bind to a routable interface.
    """
    if is_loopback(host):
        return host
    raise ValueError(
        f"host must be a loopback address (127.0.0.1, ::1, or localhost), got {host!r}: "
        f"the {service} service has no authentication and must stay behind the API gateway"
    )
