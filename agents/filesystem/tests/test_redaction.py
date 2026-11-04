"""Redaction tests. All strings are synthetic — never a real secret.

The false-POSITIVE tests matter more than the true positives: a missed secret
exposes one value, while an over-eager detector silently shreds legitimate
documentation across thousands of files and trains everyone to ignore ******.

The known-false-negative tests are deliberate. They pin the LIMITS of content
redaction as a reviewable contract, so nobody reads this suite as a promise
that the corpus is clean.

A few fixtures are Dutch on purpose (the keys ``wachtwoord`` and ``sleutel``
and one Dutch prose sentence): the default key and separator patterns cover
Dutch documentation as well, and these cases keep that coverage from
regressing.
"""

import json

import pytest

from polder_agent_filesystem.config import ParserExtensionConfig, ParsersConfig, RedactionConfig
from polder_agent_filesystem.processor.parser_registry import extract_text
from polder_agent_filesystem.processor.redaction import redact_text, redact_value


@pytest.fixture
def cfg() -> RedactionConfig:
    return RedactionConfig()


# --- Tier 1: key-aware ------------------------------------------------------


@pytest.mark.parametrize(
    "key",
    [
        "password",
        "Password",
        "wachtwoord",  # Dutch: covered by the default patterns
        "pwd",
        "pw",
        "secret",
        "apiKey",
        "api_key",
        "token",
        "credential",
        "passphrase",
        "clientSecret",
        "connectionString",
        "privateKey",
        "community",
        "sleutel",  # Dutch
    ],
)
def test_strong_key_redacts_regardless_of_value(key, cfg):
    """The value is never inspected: plaintext and base64 must fare alike."""
    for value in ["hunter2", "aG9yc2ViYXR0ZXJ5c3RhcGxl", "x" * 40]:
        out, hit = redact_value(key, value, cfg)
        assert hit, f"{key}={value!r} not redacted"
        assert out == "******", f"{key}={value!r} not redacted"


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("Key", "4"),  # a product-key ID column, not a secret
        ("password", ""),  # empty
        ("password", "${DB_PASS}"),  # env placeholder, not the secret itself
        ("password", "true"),
        ("apiKey", "550e8400-e29b-41d4-a716-446655440000"),  # a GUID identifier
    ],
)
def test_benign_values_are_left_alone(key, value, cfg):
    out, hit = redact_value(key, value, cfg)
    assert not hit
    assert out == value


@pytest.mark.parametrize(
    "key",
    [
        "author",  # contains 'auth'
        "certification",  # contains 'cert'
        "Secretariat",  # contains 'secret'... but as an ordinary word
        "keyboard",  # contains 'key'
        "monkeys",
    ],
)
def test_words_that_merely_contain_a_trigger_are_not_redacted(key, cfg):
    """These are common file names and column headers in real document
    collections. Shredding them is a worse outcome than missing a secret."""
    out, hit = redact_value(key, "ordinary documentation value", cfg)
    assert not hit, f"{key!r} false-positived"
    assert out == "ordinary documentation value"


def test_secretariat_is_not_redacted_even_with_a_long_value(cfg):
    # File names such as 'Rack_10_North_ExecutiveSecretariat.docx' are common.
    out, hit = redact_value("ExecutiveSecretariat", "Rack 10 North", cfg)
    assert not hit
    assert out == "Rack 10 North"


# --- Tier 2: value-shape ----------------------------------------------------


def test_pem_private_key_block_is_removed(cfg):
    text = (
        "For the AS2 link:\n"
        "-----BEGIN RSA PRIVATE KEY-----\n"  # gitleaks:allow (synthetic test key)
        "MIIEowIBAAKCAQEAxyz123nepdata\nabcd\n"
        "-----END RSA PRIVATE KEY-----\n"
        "Then restart."
    )
    out, hits = redact_text(text, cfg)
    assert hits >= 1
    assert "BEGIN RSA PRIVATE KEY" not in out
    assert "MIIEowIBAAKCAQEAxyz123nepdata" not in out
    assert "Then restart." in out  # context survives


def test_jwt_is_removed(cfg):
    text = (
        "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
        "eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r-nepdata"
    )
    out, hits = redact_text(text, cfg)
    assert hits >= 1
    assert "eyJhbGciOiJIUzI1NiIs" not in out


def test_connection_string_password_redacted_label_kept(cfg):
    text = "Server=db01;Database=orders;User Id=svc;Password=Summer2024!;"
    out, hits = redact_text(text, cfg)
    assert hits >= 1
    assert "Summer2024!" not in out
    assert "Password=" in out  # label survives -> still classifiable
    assert "Server=db01" in out


def test_url_embedded_credentials_redacted(cfg):
    text = "Connect via https://svc:Pa55w0rdX@gateway.example.test/api"
    out, hits = redact_text(text, cfg)
    assert hits >= 1
    assert "Pa55w0rdX" not in out
    assert "gateway.example.test" in out


@pytest.mark.parametrize(
    ("line", "secret"),
    [
        ("password: hunter2xyz", "hunter2xyz"),
        ("Password = Summer2024!", "Summer2024!"),
        ("wachtwoord: Summer2024!", "Summer2024!"),  # Dutch label
        ("Wachtwoord = Summer2024!", "Summer2024!"),  # Dutch label
        ("snmp-server community R3adOnly-Str1ng", "R3adOnly-Str1ng"),
    ],
)
def test_labelled_secrets_are_redacted(line, secret, cfg):
    out, hits = redact_text(line, cfg)
    assert hits >= 1, f"{line!r} not caught"
    assert secret not in out


@pytest.mark.parametrize(
    "line",
    [
        "The password is Summer2024!",
        "Het wachtwoord is Summer2024!",  # Dutch prose form
    ],
)
def test_prose_form_is_caught_when_the_label_is_adjacent(line, cfg):
    """'is' (and its Dutch counterparts) are in the separator class because that
    is how documentation actually phrases it; an [:=]-only pattern misses this."""
    out, hits = redact_text(line, cfg)
    assert hits >= 1
    assert "Summer2024!" not in out


# --- The honest limits ------------------------------------------------------


def test_KNOWN_LIMIT_prose_secret_far_from_its_label_is_not_caught(cfg):
    """DELIBERATE. The value sits several words from the label with no
    separator. A proximity regex could catch it, at a false-positive cost that
    would shred ordinary documentation. Pinned so the limit stays visible."""
    text = "The password for the production system was sent by email: Summer2024"
    out, _ = redact_text(text, cfg)
    assert "Summer2024" in out, "behaviour changed — update the docs and CHANGELOG"


def test_KNOWN_LIMIT_spreadsheet_column_header_far_from_value(cfg):
    """DELIBERATE. parse_xlsx drops empty cells before joining, so a header
    row and its value row are different lines with no adjacency. This is why
    password spreadsheets have to be EXCLUDED by name rather than redacted."""
    text = "[sheet: Passwords]\nSystem | User | Code\nbilling | admin | Summer2024"
    out, _ = redact_text(text, cfg)
    assert "Summer2024" in out, "behaviour changed — update the docs and CHANGELOG"


def test_KNOWN_LIMIT_opaque_key_with_base64_value(cfg):
    """DELIBERATE. A key named 'field3' holding a base64 blob is unreachable
    without an entropy heuristic, which would misfire on the GUIDs, hashes and
    article numbers real document collections are full of."""
    _, hit = redact_value("field3", "aG9yc2ViYXR0ZXJ5c3RhcGxl", cfg)
    assert not hit, "behaviour changed — update the docs and CHANGELOG"


# --- End-to-end through the choke point -------------------------------------


def test_redaction_fires_for_a_NON_structured_parser(tmp_path):
    """The whole point of the choke point: html/docx/pdf have no keys left,
    so tier 2 must still run on their final text."""
    parsers = ParsersConfig(
        extensions={"html": ParserExtensionConfig(enabled=True, block_max_chars=900)},
        redaction=RedactionConfig(),
    )
    f = tmp_path / "manual.html"
    f.write_text(
        "<html><body><p>Connect with Password=Summer2024! on port 8080.</p></body></html>",
        encoding="utf-8",
    )
    text = extract_text(str(f), "html", parsers)
    assert "Summer2024!" not in text
    assert "******" in text
    assert "port 8080" in text


def test_nodered_credential_redacted_by_key_not_by_shape(tmp_path):
    """Tier 1: an influxdb token has no recognisable shape, only a key name."""
    parsers = ParsersConfig(
        extensions={
            "json": ParserExtensionConfig(
                enabled=True,
                block_max_chars=900,
                max_depth=20,
                max_records=5000,
                max_value_chars=400,
            )
        },
        redaction=RedactionConfig(),
    )
    flow = [
        {"id": "t", "type": "tab", "label": "T"},
        {
            "id": "n1",
            "type": "influxdb out",
            "z": "t",
            "name": "Metrics store",
            "token": "aG9yc2ViYXR0ZXJ5c3RhcGxlMTIz",  # gitleaks:allow (synthetic)
            "database": "plant_metrics",
            "wires": [],
        },
    ]
    f = tmp_path / "flows.json"
    f.write_text(json.dumps(flow), encoding="utf-8")
    text = extract_text(str(f), "json", parsers)
    assert "aG9yc2ViYXR0ZXJ5c3RhcGxlMTIz" not in text
    assert "token = ******" in text
    assert "plant_metrics" in text  # non-secret config survives


def test_redaction_can_be_disabled(tmp_path):
    parsers = ParsersConfig(
        extensions={"html": ParserExtensionConfig(enabled=True, block_max_chars=900)},
        redaction=RedactionConfig(enabled=False),
    )
    f = tmp_path / "x.html"
    f.write_text("<html><body><p>Password=Summer2024!</p></body></html>", encoding="utf-8")
    assert "Summer2024!" in extract_text(str(f), "html", parsers)
