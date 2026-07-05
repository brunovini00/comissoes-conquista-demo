from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import parse_qs, unquote, urlparse
from pathlib import Path
import base64
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import time
import unicodedata
import uuid
import zipfile
from io import BytesIO
from xml.sax.saxutils import escape as xml_escape


ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "data" / "comissoes.sqlite3"
UPLOAD_DIR = ROOT / "uploads"
STATIC_DIR = ROOT / "static"
MONTH_ORDER = {
    "janeiro": 1,
    "fevereiro": 2,
    "marco": 3,
    "março": 3,
    "abril": 4,
    "maio": 5,
    "junho": 6,
    "julho": 7,
    "agosto": 8,
    "setembro": 9,
    "outubro": 10,
    "novembro": 11,
    "dezembro": 12,
}


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def only_digits(value):
    return re.sub(r"\D+", "", value or "")


def normalize_text(value):
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def clean_provider_name(value):
    text = str(value or "").strip()
    text = re.sub(r"^\s*\d{2}\.?\d{3}\.?\d{3}\s*", "", text)
    return re.sub(r"\s+", " ", text).strip()


def provider_key(value):
    text = normalize_text(clean_provider_name(value))
    noise = {"", "sem nf", "liberado sem nf", "liberado pagamento sem nf", "nao emite nf", "negativo"}
    return "" if text in noise else text


def money(value):
    if value in ("", None):
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace("R$", "").replace(" ", "")
    if "," in text and "." in text:
        text = text.replace(".", "").replace(",", ".")
    elif "," in text:
        text = text.replace(",", ".")
    try:
        return float(text)
    except ValueError:
        return 0.0


def week_label_from_text(*values):
    text = " ".join(str(value or "") for value in values)
    match = re.search(
        r"\b([1-5])\s*s(?:emana)?\s+"
        r"(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b",
        text,
        re.IGNORECASE,
    )
    if not match:
        return ""
    month = match.group(2).lower()
    month = "março" if month in ("marco", "março") else month
    return f"{match.group(1)}s {month.capitalize()}"


def payment_date_key(payment_date, source_sheet):
    text = str(payment_date or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", text):
        return text

    digits = re.sub(r"\D+", "", text)
    if len(digits) == 8:
        day = int(digits[:2])
        month = int(digits[2:4])
        year = int(digits[4:])
        if 1 <= day <= 31 and 1 <= month <= 12:
            return f"{year:04d}-{month:02d}-{day:02d}"
    if len(digits) == 6:
        day = int(digits[:2])
        month = int(digits[2:4])
        year = 2000 + int(digits[4:])
        if 1 <= day <= 31 and 1 <= month <= 12:
            return f"{year:04d}-{month:02d}-{day:02d}"

    match = re.search(r"(?:^|\D)(\d{2})(\d{2})(?:\D|$)", str(source_sheet or ""))
    if match:
        day = int(match.group(1))
        month = int(match.group(2))
        if 1 <= day <= 31 and 1 <= month <= 12:
            return f"2026-{month:02d}-{day:02d}"
    return ""


def week_label_from_date_key(date_key, fallback_text=""):
    label = week_label_from_text(fallback_text)
    if label:
        return label
    match = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", date_key or "")
    if not match:
        return ""
    month_names = {
        "01": "Janeiro",
        "02": "Fevereiro",
        "03": "Março",
        "04": "Abril",
        "05": "Maio",
        "06": "Junho",
        "07": "Julho",
        "08": "Agosto",
        "09": "Setembro",
        "10": "Outubro",
        "11": "Novembro",
        "12": "Dezembro",
    }
    day = int(match.group(3))
    week = min(((day - 1) // 7) + 1, 5)
    return f"{week}s {month_names[match.group(2)]}"


def week_sort_key(label):
    match = re.search(r"([1-5])s\s+(.+)", label.lower())
    if not match:
        return (99, 99, label)
    return (MONTH_ORDER.get(match.group(2), 99), int(match.group(1)), label)


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS partners (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                cnpj TEXT,
                cnpj_digits TEXT,
                provider TEXT,
                provider_key TEXT,
                pix TEXT,
                pix_type TEXT,
                availability TEXT NOT NULL DEFAULT 'ativo',
                aliases TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                partner_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
                payment_type TEXT NOT NULL DEFAULT 'semanal',
                reference TEXT,
                source_sheet TEXT,
                nf_number TEXT,
                nf_value REAL NOT NULL DEFAULT 0,
                amount REAL NOT NULL DEFAULT 0,
                pix TEXT,
                payment_date TEXT,
                status TEXT NOT NULL DEFAULT 'pendente',
                notes TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS attachments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
                partner_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                mime_type TEXT,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                uploaded_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_partners_search ON partners(name, cnpj_digits);
            CREATE INDEX IF NOT EXISTS idx_payments_partner ON payments(partner_id);
            CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
            """
        )
        existing = [row["name"] for row in conn.execute("PRAGMA table_info(partners)").fetchall()]
        if "provider_key" not in existing:
            conn.execute("ALTER TABLE partners ADD COLUMN provider_key TEXT")
        if "aliases" not in existing:
            conn.execute("ALTER TABLE partners ADD COLUMN aliases TEXT")
        if "pix_type" not in existing:
            conn.execute("ALTER TABLE partners ADD COLUMN pix_type TEXT")
        if "availability" not in existing:
            conn.execute("ALTER TABLE partners ADD COLUMN availability TEXT NOT NULL DEFAULT 'ativo'")


def row_to_dict(row):
    return dict(row) if row else None


def partner_payload(row):
    data = row_to_dict(row)
    if not data:
        return None
    data["total_paid"] = data.get("total_paid") or 0
    data["open_amount"] = data.get("open_amount") or 0
    data["payments_count"] = data.get("payments_count") or 0
    data["availability"] = data.get("availability") or "ativo"
    return data


def excel_col(index):
    letters = ""
    while index:
        index, rem = divmod(index - 1, 26)
        letters = chr(65 + rem) + letters
    return letters


def xlsx_cell(row_index, col_index, value, style=""):
    ref = f"{excel_col(col_index)}{row_index}"
    style_attr = f' s="{style}"' if style else ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return f'<c r="{ref}"{style_attr}><v>{value}</v></c>'
    text = xml_escape(str(value or ""))
    return f'<c r="{ref}" t="inlineStr"{style_attr}><is><t>{text}</t></is></c>'


def build_xlsx(headers, rows):
    sheet_rows = []
    sheet_rows.append(
        '<row r="1">' + "".join(xlsx_cell(1, idx + 1, header, "1") for idx, header in enumerate(headers)) + "</row>"
    )
    for row_number, row in enumerate(rows, start=2):
        sheet_rows.append(
            f'<row r="{row_number}">' + "".join(xlsx_cell(row_number, idx + 1, value) for idx, value in enumerate(row)) + "</row>"
        )
    last_col = excel_col(len(headers))
    last_row = max(len(rows) + 1, 1)
    widths = "".join(f'<col min="{i}" max="{i}" width="{width}" customWidth="1"/>' for i, width in enumerate([28, 20, 32, 16, 28, 18, 32, 14, 16, 16], start=1))
    worksheet = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <cols>{widths}</cols>
  <sheetData>{''.join(sheet_rows)}</sheetData>
  <autoFilter ref="A1:{last_col}{last_row}"/>
</worksheet>"""
    workbook = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Parceiros" sheetId="1" r:id="rId1"/></sheets></workbook>"""
    rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"""
    wb_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>"""
    styles = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F4FB"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="1" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>"""
    content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>"""
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", rels)
        archive.writestr("xl/workbook.xml", workbook)
        archive.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        archive.writestr("xl/worksheets/sheet1.xml", worksheet)
        archive.writestr("xl/styles.xml", styles)
    return buffer.getvalue()


class AppHandler(SimpleHTTPRequestHandler):
    server_version = "ConquistaComissoes/1.0"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/":
            return self.send_file(STATIC_DIR / "index.html", "text/html; charset=utf-8")
        if path.startswith("/static/"):
            rel = unquote(path.replace("/static/", "", 1))
            return self.send_static(STATIC_DIR / rel)
        if path == "/api/summary":
            return self.get_summary()
        if path == "/api/week-tabs":
            return self.get_week_tabs()
        if path == "/api/partners":
            return self.get_partners(parsed.query)
        if path == "/api/partners/export":
            return self.export_partners(parsed.query)
        if re.fullmatch(r"/api/partners/\d+", path):
            return self.get_partner(int(path.rsplit("/", 1)[1]))
        if path == "/api/payments":
            return self.get_payments(parsed.query)
        if re.fullmatch(r"/api/attachments/\d+/download", path):
            return self.download_attachment(int(path.split("/")[3]))
        self.send_error(404, "Nao encontrado")

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/partners":
            return self.create_partner()
        if parsed.path == "/api/payments":
            return self.create_payment()
        self.send_error(404, "Nao encontrado")

    def do_PUT(self):
        parsed = urlparse(self.path)
        if re.fullmatch(r"/api/partners/\d+", parsed.path):
            return self.update_partner(int(parsed.path.rsplit("/", 1)[1]))
        if re.fullmatch(r"/api/payments/\d+", parsed.path):
            return self.update_payment(int(parsed.path.rsplit("/", 1)[1]))
        self.send_error(404, "Nao encontrado")

    def do_DELETE(self):
        parsed = urlparse(self.path)
        if re.fullmatch(r"/api/partners/\d+", parsed.path):
            return self.delete_partner(int(parsed.path.rsplit("/", 1)[1]))
        if re.fullmatch(r"/api/attachments/\d+", parsed.path):
            return self.delete_attachment(int(parsed.path.rsplit("/", 1)[1]))
        self.send_error(404, "Nao encontrado")

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path, content_type=None):
        if not path.exists() or not path.is_file():
            self.send_error(404, "Arquivo nao encontrado")
            return
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_static(self, path):
        try:
            resolved = path.resolve()
            if not str(resolved).startswith(str(STATIC_DIR.resolve())):
                raise ValueError
        except ValueError:
            self.send_error(403)
            return
        self.send_file(resolved)

    def get_summary(self):
        with db() as conn:
            summary = row_to_dict(conn.execute(
                """
                SELECT
                    (SELECT COUNT(*) FROM partners) AS partners,
                    COUNT(*) AS payments,
                    COALESCE(SUM(amount), 0) AS total_amount,
                    COALESCE(SUM(CASE WHEN status = 'concluido' THEN amount ELSE 0 END), 0) AS paid_amount,
                    COALESCE(SUM(CASE WHEN status <> 'concluido' THEN amount ELSE 0 END), 0) AS open_amount,
                    COALESCE(SUM(CASE WHEN payment_type = 'mensal' THEN amount ELSE 0 END), 0) AS monthly_amount,
                    COALESCE(SUM(CASE WHEN payment_type = 'semanal' THEN amount ELSE 0 END), 0) AS weekly_amount
                FROM payments
                """
            ).fetchone())
            recent = [row_to_dict(r) for r in conn.execute(
                """
                SELECT p.id, p.reference, p.amount, p.status, p.nf_number, p.source_sheet,
                       partners.name AS partner_name, partners.cnpj
                FROM payments p
                JOIN partners ON partners.id = p.partner_id
                ORDER BY p.id DESC
                LIMIT 8
                """
            )]
        self.send_json({"summary": summary, "recent": recent})

    def get_week_tabs(self):
        with db() as conn:
            rows = conn.execute(
                """
                SELECT payment_date, source_sheet, amount
                FROM payments
                WHERE payment_type = 'semanal'
                """
            ).fetchall()
        tabs = {}
        for row in rows:
            key = payment_date_key(row["payment_date"], row["source_sheet"])
            if not key:
                continue
            label = week_label_from_date_key(key, row["source_sheet"]) or key
            current = tabs.setdefault(key, {"key": key, "label": label, "count": 0, "total": 0})
            current["count"] += 1
            current["total"] += row["amount"] or 0
        ordered = sorted(tabs.values(), key=lambda item: item["key"])
        self.send_json({"tabs": ordered})

    def get_partners(self, query):
        params = parse_qs(query)
        term = (params.get("q", [""])[0] or "").strip()
        availability = (params.get("availability", [""])[0] or "").strip()
        like = f"%{term}%"
        digit_term = only_digits(term)
        sql = """
            SELECT partners.*,
                   COUNT(payments.id) AS payments_count,
                   COALESCE(SUM(CASE WHEN payments.status = 'concluido' THEN payments.amount ELSE 0 END), 0) AS total_paid,
                   COALESCE(SUM(CASE WHEN payments.status <> 'concluido' THEN payments.amount ELSE 0 END), 0) AS open_amount
            FROM partners
            LEFT JOIN payments ON payments.partner_id = partners.id
        """
        args = []
        where = []
        if term:
            clauses = ["partners.name LIKE ?", "partners.cnpj LIKE ?", "partners.provider LIKE ?", "partners.aliases LIKE ?"]
            args = [like, like, like, like]
            if digit_term:
                clauses.append("partners.cnpj_digits LIKE ?")
                args.append(f"%{digit_term}%")
            where.append("(" + " OR ".join(clauses) + ")")
        if availability in {"ativo", "inativo"}:
            where.append("COALESCE(partners.availability, 'ativo') = ?")
            args.append(availability)
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " GROUP BY partners.id ORDER BY partners.name COLLATE NOCASE LIMIT 60"
        with db() as conn:
            partners = [partner_payload(r) for r in conn.execute(sql, args)]
        self.send_json({"partners": partners})

    def get_partner(self, partner_id):
        with db() as conn:
            partner = partner_payload(conn.execute(
                """
                SELECT partners.*,
                       COUNT(payments.id) AS payments_count,
                       COALESCE(SUM(CASE WHEN payments.status = 'concluido' THEN payments.amount ELSE 0 END), 0) AS total_paid,
                       COALESCE(SUM(CASE WHEN payments.status <> 'concluido' THEN payments.amount ELSE 0 END), 0) AS open_amount
                FROM partners
                LEFT JOIN payments ON payments.partner_id = partners.id
                WHERE partners.id = ?
                GROUP BY partners.id
                """,
                (partner_id,),
            ).fetchone())
            if not partner:
                return self.send_json({"error": "Parceiro nao encontrado"}, 404)
            payments = [row_to_dict(r) for r in conn.execute(
                """
                SELECT p.*,
                       COUNT(a.id) AS attachment_count
                FROM payments p
                LEFT JOIN attachments a ON a.payment_id = p.id
                WHERE p.partner_id = ?
                GROUP BY p.id
                ORDER BY p.id DESC
                """,
                (partner_id,),
            )]
            attachments = [row_to_dict(r) for r in conn.execute(
                """
                SELECT a.*, p.reference, p.nf_number
                FROM attachments a
                JOIN payments p ON p.id = a.payment_id
                WHERE a.partner_id = ?
                ORDER BY a.uploaded_at DESC
                """,
                (partner_id,),
            )]
            attachments_by_payment = {}
            for item in attachments:
                attachments_by_payment.setdefault(item["payment_id"], []).append(item)
            for payment in payments:
                payment["attachments"] = attachments_by_payment.get(payment["id"], [])
        self.send_json({"partner": partner, "payments": payments, "attachments": attachments})

    def get_payments(self, query):
        params = parse_qs(query)
        term = (params.get("q", [""])[0] or "").strip()
        status = (params.get("status", [""])[0] or "").strip()
        args = []
        where = []
        if term:
            like = f"%{term}%"
            digit_term = only_digits(term)
            clauses = [
                "partners.name LIKE ?",
                "partners.cnpj LIKE ?",
                "partners.provider LIKE ?",
                "partners.aliases LIKE ?",
                "payments.reference LIKE ?",
                "payments.nf_number LIKE ?",
                "payments.source_sheet LIKE ?",
            ]
            args.extend([like, like, like, like, like, like, like])
            if digit_term:
                clauses.append("partners.cnpj_digits LIKE ?")
                args.append(f"%{digit_term}%")
            where.append("(" + " OR ".join(clauses) + ")")
        if status:
            where.append("payments.status = ?")
            args.append(status)
        sql = """
            SELECT payments.*, partners.name AS partner_name, partners.cnpj, partners.provider,
                   COUNT(attachments.id) AS attachment_count
            FROM payments
            JOIN partners ON partners.id = payments.partner_id
            LEFT JOIN attachments ON attachments.payment_id = payments.id
        """
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " GROUP BY payments.id ORDER BY payments.id DESC LIMIT 2000"
        with db() as conn:
            payments = [row_to_dict(r) for r in conn.execute(sql, args)]
        self.send_json({"payments": payments})

    def create_partner(self):
        payload = self.read_json()
        name = (payload.get("name") or "").strip()
        if not name:
            return self.send_json({"error": "Informe o nome do parceiro."}, 400)
        cnpj = (payload.get("cnpj") or "").strip()
        current = now_iso()
        with db() as conn:
            cur = conn.execute(
                """
                INSERT INTO partners (name, cnpj, cnpj_digits, provider, provider_key, pix, pix_type, availability, aliases, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    name,
                    cnpj,
                    only_digits(cnpj),
                    payload.get("provider", "").strip(),
                    provider_key(payload.get("provider", "")),
                    payload.get("pix", "").strip(),
                    (payload.get("pix_type") or "").strip(),
                    payload.get("availability") if payload.get("availability") in {"ativo", "inativo"} else "ativo",
                    name,
                    current,
                    current,
                ),
            )
            partner = row_to_dict(conn.execute("SELECT * FROM partners WHERE id = ?", (cur.lastrowid,)).fetchone())
        self.send_json({"partner": partner}, 201)

    def update_partner(self, partner_id):
        payload = self.read_json()
        name = (payload.get("name") or "").strip()
        if not name:
            return self.send_json({"error": "Informe o nome do parceiro."}, 400)
        cnpj = (payload.get("cnpj") or "").strip()
        provider = (payload.get("provider") or "").strip()
        aliases = (payload.get("aliases") or name).strip()
        availability = payload.get("availability") if payload.get("availability") in {"ativo", "inativo"} else "ativo"
        current = now_iso()
        with db() as conn:
            existing = conn.execute("SELECT id FROM partners WHERE id = ?", (partner_id,)).fetchone()
            if not existing:
                return self.send_json({"error": "Parceiro nao encontrado."}, 404)
            conn.execute(
                """
                UPDATE partners
                SET name = ?,
                    cnpj = ?,
                    cnpj_digits = ?,
                    provider = ?,
                    provider_key = ?,
                    pix = ?,
                    pix_type = ?,
                    availability = ?,
                    aliases = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    name,
                    cnpj,
                    only_digits(cnpj),
                    provider,
                    provider_key(provider),
                    (payload.get("pix") or "").strip(),
                    (payload.get("pix_type") or "").strip(),
                    availability,
                    aliases,
                    current,
                    partner_id,
                ),
            )
            partner = row_to_dict(conn.execute("SELECT * FROM partners WHERE id = ?", (partner_id,)).fetchone())
        self.send_json({"partner": partner})

    def delete_partner(self, partner_id):
        with db() as conn:
            partner = conn.execute("SELECT * FROM partners WHERE id = ?", (partner_id,)).fetchone()
            if not partner:
                return self.send_json({"error": "Parceiro nao encontrado."}, 404)
            conn.execute("DELETE FROM partners WHERE id = ?", (partner_id,))
        self.send_json({"ok": True})

    def export_partners(self, query):
        params = parse_qs(query)
        term = (params.get("q", [""])[0] or "").strip()
        availability = (params.get("availability", [""])[0] or "").strip()
        like = f"%{term}%"
        digit_term = only_digits(term)
        sql = """
            SELECT partners.name,
                   partners.cnpj,
                   partners.provider,
                   partners.pix_type,
                   partners.pix,
                   COALESCE(partners.availability, 'ativo') AS availability,
                   partners.aliases,
                   COUNT(payments.id) AS payments_count,
                   COALESCE(SUM(CASE WHEN payments.status = 'concluido' THEN payments.amount ELSE 0 END), 0) AS total_paid,
                   COALESCE(SUM(CASE WHEN payments.status <> 'concluido' THEN payments.amount ELSE 0 END), 0) AS open_amount
            FROM partners
            LEFT JOIN payments ON payments.partner_id = partners.id
        """
        args = []
        where = []
        if term:
            clauses = ["partners.name LIKE ?", "partners.cnpj LIKE ?", "partners.provider LIKE ?", "partners.aliases LIKE ?"]
            args.extend([like, like, like, like])
            if digit_term:
                clauses.append("partners.cnpj_digits LIKE ?")
                args.append(f"%{digit_term}%")
            where.append("(" + " OR ".join(clauses) + ")")
        if availability in {"ativo", "inativo"}:
            where.append("COALESCE(partners.availability, 'ativo') = ?")
            args.append(availability)
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " GROUP BY partners.id ORDER BY partners.name COLLATE NOCASE"
        with db() as conn:
            rows = [row_to_dict(row) for row in conn.execute(sql, args)]
        headers = [
            "Parceiro",
            "CNPJ/CPF",
            "Razao Social",
            "Tipo PIX",
            "Chave PIX",
            "Disponibilidade",
            "Aliases de busca",
            "Lancamentos",
            "Total pago",
            "Em aberto",
        ]
        data = [[
            row.get("name") or "",
            row.get("cnpj") or "",
            row.get("provider") or "",
            row.get("pix_type") or "",
            row.get("pix") or "",
            row.get("availability") or "ativo",
            row.get("aliases") or "",
            row.get("payments_count") or 0,
            row.get("total_paid") or 0,
            row.get("open_amount") or 0,
        ] for row in rows]
        workbook = build_xlsx(headers, data)
        filename = f"parceiros-conquista-{time.strftime('%Y%m%d-%H%M')}.xlsx"
        self.send_response(200)
        self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        self.send_header("Content-Disposition", f"attachment; filename=\"{filename}\"")
        self.send_header("Content-Length", str(len(workbook)))
        self.end_headers()
        self.wfile.write(workbook)

    def create_payment(self):
        payload = self.read_json()
        partner_id = int(payload.get("partner_id") or 0)
        amount_value = money(payload.get("amount"))
        if not partner_id:
            return self.send_json({"error": "Selecione ou cadastre um parceiro."}, 400)
        if amount_value <= 0:
            return self.send_json({"error": "Informe um valor maior que zero."}, 400)
        current = now_iso()
        with db() as conn:
            partner = conn.execute("SELECT * FROM partners WHERE id = ?", (partner_id,)).fetchone()
            if not partner:
                return self.send_json({"error": "Parceiro nao encontrado."}, 404)
            cur = conn.execute(
                """
                INSERT INTO payments (
                    partner_id, payment_type, reference, source_sheet, nf_number, nf_value,
                    amount, pix, payment_date, status, notes, created_at, updated_at
                ) VALUES (?, ?, ?, 'Lançamento manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    partner_id,
                    payload.get("payment_type") or "semanal",
                    payload.get("reference", "").strip(),
                    payload.get("nf_number", "").strip(),
                    money(payload.get("nf_value")) or amount_value,
                    amount_value,
                    payload.get("pix", "").strip() or partner["pix"],
                    payload.get("payment_date", "").strip(),
                    payload.get("status") or "pendente",
                    payload.get("notes", "").strip(),
                    current,
                    current,
                ),
            )
            payment_id = cur.lastrowid
            attachment = payload.get("attachment")
            if attachment and attachment.get("data"):
                self.save_attachment(conn, payment_id, partner_id, attachment)
            payment = row_to_dict(conn.execute("SELECT * FROM payments WHERE id = ?", (payment_id,)).fetchone())
        self.send_json({"payment": payment}, 201)

    def update_payment(self, payment_id):
        payload = self.read_json()
        partner_id = int(payload.get("partner_id") or 0)
        amount_value = money(payload.get("amount"))
        if not partner_id:
            return self.send_json({"error": "Selecione um parceiro."}, 400)
        current = now_iso()
        with db() as conn:
            payment = conn.execute("SELECT id FROM payments WHERE id = ?", (payment_id,)).fetchone()
            if not payment:
                return self.send_json({"error": "Pagamento nao encontrado."}, 404)
            partner = conn.execute("SELECT * FROM partners WHERE id = ?", (partner_id,)).fetchone()
            if not partner:
                return self.send_json({"error": "Parceiro nao encontrado."}, 404)
            conn.execute(
                """
                UPDATE payments
                SET partner_id = ?,
                    payment_type = ?,
                    reference = ?,
                    nf_number = ?,
                    nf_value = ?,
                    amount = ?,
                    pix = ?,
                    payment_date = ?,
                    status = ?,
                    notes = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    partner_id,
                    payload.get("payment_type") or "semanal",
                    (payload.get("reference") or "").strip(),
                    (payload.get("nf_number") or "").strip(),
                    money(payload.get("nf_value")),
                    amount_value,
                    (payload.get("pix") or "").strip() or partner["pix"],
                    (payload.get("payment_date") or "").strip(),
                    payload.get("status") or "pendente",
                    (payload.get("notes") or "").strip(),
                    current,
                    payment_id,
                ),
            )
            attachment = payload.get("attachment")
            if attachment and attachment.get("data"):
                self.save_attachment(conn, payment_id, partner_id, attachment)
            updated = row_to_dict(conn.execute("SELECT * FROM payments WHERE id = ?", (payment_id,)).fetchone())
        self.send_json({"payment": updated})

    def save_attachment(self, conn, payment_id, partner_id, attachment):
        original = os.path.basename(attachment.get("name") or "nota-fiscal")
        ext = Path(original).suffix[:12]
        stored = f"{payment_id}-{uuid.uuid4().hex}{ext}"
        raw_data = attachment.get("data", "")
        if "," in raw_data:
            raw_data = raw_data.split(",", 1)[1]
        content = base64.b64decode(raw_data)
        target = UPLOAD_DIR / stored
        target.write_bytes(content)
        conn.execute(
            """
            INSERT INTO attachments (payment_id, partner_id, original_name, stored_name, mime_type, size_bytes, uploaded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (payment_id, partner_id, original, stored, attachment.get("type") or "application/octet-stream", len(content), now_iso()),
        )

    def download_attachment(self, attachment_id):
        with db() as conn:
            item = conn.execute("SELECT * FROM attachments WHERE id = ?", (attachment_id,)).fetchone()
            if not item:
                return self.send_error(404, "Anexo nao encontrado")
            path = UPLOAD_DIR / item["stored_name"]
            if not path.exists():
                return self.send_error(404, "Arquivo fisico nao encontrado")
            self.send_response(200)
            self.send_header("Content-Type", item["mime_type"] or "application/octet-stream")
            self.send_header("Content-Disposition", f"inline; filename=\"{item['original_name']}\"")
            self.send_header("Content-Length", str(path.stat().st_size))
            self.end_headers()
            with path.open("rb") as handle:
                shutil.copyfileobj(handle, self.wfile)

    def delete_attachment(self, attachment_id):
        with db() as conn:
            item = conn.execute("SELECT * FROM attachments WHERE id = ?", (attachment_id,)).fetchone()
            if not item:
                return self.send_json({"error": "Anexo nao encontrado."}, 404)
            path = UPLOAD_DIR / item["stored_name"]
            conn.execute("DELETE FROM attachments WHERE id = ?", (attachment_id,))
        if path.exists():
            path.unlink()
        self.send_json({"ok": True})


if __name__ == "__main__":
    init_db()
    port = int(os.environ.get("PORT", "8787"))
    server = ThreadingHTTPServer(("127.0.0.1", port), AppHandler)
    print(f"Conquista Controle de Comissionamento em http://127.0.0.1:{port}")
    server.serve_forever()
