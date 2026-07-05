from pathlib import Path
import difflib
import re
import sqlite3
import sys
import time
import unicodedata

import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "data" / "comissoes.sqlite3"
DEFAULT_XLSX = Path(r"C:\Users\bruno\Downloads\Conquista Controle de Comissionamento.xlsx")


def only_digits(value):
    return re.sub(r"\D+", "", str(value or ""))


def normalize_text(value):
    text = unicodedata.normalize("NFKD", clean(value))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def clean(value):
    if pd.isna(value):
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def blankish(value):
    return clean(value).lower() in {"", "-", "nan", "none"}


def clean_provider_name(value):
    text = clean(value)
    text = re.sub(r"^\s*\d{2}\.?\d{3}\.?\d{3}\s*", "", text)
    return re.sub(r"\s+", " ", text).strip()


def provider_key(value):
    text = normalize_text(clean_provider_name(value))
    noise = {"", "sem nf", "liberado sem nf", "liberado pagamento sem nf", "nao emite nf", "negativo"}
    if text in noise:
        return ""
    return text


def money(value):
    if pd.isna(value) or value == "":
        return 0.0
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace("R$", "").replace(" ", "")
    if text in {"-", "R$-", "nan"}:
        return 0.0
    if "," in text and "." in text:
        text = text.replace(".", "").replace(",", ".")
    elif "," in text:
        text = text.replace(",", ".")
    try:
        return float(text)
    except ValueError:
        return 0.0


def parse_payment_date(value, sheet_name):
    digits = only_digits(clean(value))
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

    match = re.search(r"(?:^|\D)(\d{2})(\d{2})(?:\D|$)", sheet_name)
    if match:
        day = int(match.group(1))
        month = int(match.group(2))
        if 1 <= day <= 31 and 1 <= month <= 12:
            return f"2026-{month:02d}-{day:02d}"
    return ""


def status(value):
    text = clean(value).lower()
    if text in {"true", "verdadeiro", "sim", "1", "concluido", "concluído"}:
        return "concluido"
    return "pendente"


def payment_type(sheet, reference):
    text = f"{sheet} {reference}".lower()
    return "mensal" if any(word in text for word in ["porto", "itau", "itaú", "mensal"]) else "semanal"


def merge_alias(existing, name):
    aliases = [item.strip() for item in (existing or "").split(";") if item.strip()]
    if name and name not in aliases:
        aliases.append(name)
    return "; ".join(aliases)


def choose_partner_name(name, provider):
    key = provider_key(provider)
    if key:
        return clean_provider_name(provider)
    return name


def find_partner(conn, name, cnpj, provider):
    pkey = provider_key(provider)
    if pkey:
        row = conn.execute("SELECT id FROM partners WHERE provider_key = ? LIMIT 1", (pkey,)).fetchone()
        if row:
            return row[0]
    digits = only_digits(cnpj)
    if digits and len(digits) >= 11:
        row = conn.execute("SELECT id FROM partners WHERE cnpj_digits = ? LIMIT 1", (digits,)).fetchone()
        if row:
            return row[0]
    row = conn.execute("SELECT id FROM partners WHERE lower(name) = lower(?) LIMIT 1", (name,)).fetchone()
    if row:
        return row[0]
    return None


def import_sheet(conn, sheet_name, df):
    inserted = 0
    for _, raw in df.iterrows():
        name = clean(raw.get("Representante"))
        if not name:
            continue
        cnpj = clean(raw.get("CNPJ"))
        provider = clean(raw.get("Prestador"))
        pix = clean(raw.get("Chave PIX"))
        reference = "" if blankish(raw.get("Referencia")) else clean(raw.get("Referencia"))
        nf_number = "" if blankish(raw.get("Número da NF")) else clean(raw.get("Número da NF"))
        nf_value = money(raw.get("Valor NF"))
        amount = money(raw.get("Valor a Pagar")) or nf_value
        payment_date = parse_payment_date(raw.get("Data de Pagamento "), sheet_name)
        if not any([cnpj, provider, nf_number, nf_value, amount, pix, reference]):
            continue

        current = time.strftime("%Y-%m-%dT%H:%M:%S")
        partner_id = find_partner(conn, name, cnpj, provider)
        chosen_name = choose_partner_name(name, provider)
        pkey = provider_key(provider)
        if partner_id:
            current_partner = conn.execute("SELECT aliases FROM partners WHERE id = ?", (partner_id,)).fetchone()
            conn.execute(
                """
                UPDATE partners
                SET name = CASE WHEN provider_key = '' AND ? <> '' THEN ? ELSE name END,
                    cnpj = COALESCE(NULLIF(cnpj, ''), ?),
                    cnpj_digits = COALESCE(NULLIF(cnpj_digits, ''), ?),
                    provider = CASE WHEN provider_key = '' AND ? <> '' THEN ? ELSE COALESCE(NULLIF(provider, ''), ?) END,
                    provider_key = COALESCE(NULLIF(provider_key, ''), ?),
                    pix = COALESCE(NULLIF(pix, ''), ?),
                    aliases = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    pkey,
                    chosen_name,
                    cnpj,
                    only_digits(cnpj),
                    pkey,
                    provider,
                    provider,
                    pkey,
                    pix,
                    merge_alias(current_partner[0] if current_partner else "", name),
                    current,
                    partner_id,
                ),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO partners (name, cnpj, cnpj_digits, provider, provider_key, pix, aliases, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (chosen_name, cnpj, only_digits(cnpj), provider, pkey, pix, name, current, current),
            )
            partner_id = cur.lastrowid

        has_payment_data = amount != 0 or nf_value != 0 or bool(nf_number) or bool(reference)
        if has_payment_data:
            conn.execute(
                """
                INSERT INTO payments (
                    partner_id, payment_type, reference, source_sheet, nf_number, nf_value,
                    amount, pix, payment_date, status, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
                """,
                (
                    partner_id,
                    payment_type(sheet_name, reference),
                    reference,
                    sheet_name,
                    nf_number,
                    nf_value,
                    amount,
                    pix,
                    payment_date,
                    status(raw.get("Conclusão ")),
                    current,
                    current,
                ),
            )
            inserted += 1
    return inserted


def merge_orphan_partners(conn):
    orphans = conn.execute(
        """
        SELECT id, name, aliases
        FROM partners
        WHERE COALESCE(cnpj_digits, '') = ''
          AND COALESCE(provider_key, '') = ''
        """
    ).fetchall()
    for orphan in orphans:
        tokens = [
            token
            for token in normalize_text(orphan[1]).split()
            if len(token) >= 5 and token not in {"corretora", "consorcio", "consorcios"}
        ]
        target = None
        for token in tokens:
            matches = conn.execute(
                """
                SELECT id, aliases
                FROM partners
                WHERE id <> ?
                  AND COALESCE(provider_key, '') <> ''
                  AND provider_key LIKE ?
                """,
                (orphan[0], f"%{token}%"),
            ).fetchall()
            if len(matches) == 1:
                target = matches[0]
                break
        if not target:
            continue

        conn.execute("UPDATE payments SET partner_id = ? WHERE partner_id = ?", (target[0], orphan[0]))
        conn.execute("UPDATE attachments SET partner_id = ? WHERE partner_id = ?", (target[0], orphan[0]))
        conn.execute(
            "UPDATE partners SET aliases = ? WHERE id = ?",
            (merge_alias(target[1] or "", orphan[1]), target[0]),
        )
        conn.execute("DELETE FROM partners WHERE id = ?", (orphan[0],))


def aliases_set(value):
    return {normalize_text(item) for item in (value or "").split(";") if normalize_text(item)}


def merge_partner(conn, source_id, target_id):
    source = conn.execute("SELECT name, aliases FROM partners WHERE id = ?", (source_id,)).fetchone()
    target = conn.execute("SELECT aliases FROM partners WHERE id = ?", (target_id,)).fetchone()
    if not source or not target:
        return
    aliases = merge_alias(target[0] or "", source[0])
    for alias in (source[1] or "").split(";"):
        aliases = merge_alias(aliases, alias.strip())
    conn.execute("UPDATE payments SET partner_id = ? WHERE partner_id = ?", (target_id, source_id))
    conn.execute("UPDATE attachments SET partner_id = ? WHERE partner_id = ?", (target_id, source_id))
    conn.execute("UPDATE partners SET aliases = ? WHERE id = ?", (aliases, target_id))
    conn.execute("DELETE FROM partners WHERE id = ?", (source_id,))


def merge_similar_partners(conn):
    rows = conn.execute(
        """
        SELECT id, name, provider_key, aliases,
               (SELECT COUNT(1) FROM payments WHERE payments.partner_id = partners.id) AS payment_count
        FROM partners
        WHERE COALESCE(provider_key, '') <> ''
        """
    ).fetchall()
    merged = set()
    for index, left in enumerate(rows):
        if left[0] in merged:
            continue
        for right in rows[index + 1:]:
            if right[0] in merged:
                continue
            ratio = difflib.SequenceMatcher(None, left[2], right[2]).ratio()
            shared_alias = bool(aliases_set(left[3]) & aliases_set(right[3]))
            if ratio < 0.985 and not (shared_alias and ratio >= 0.90):
                continue
            target, source = (left, right) if left[4] >= right[4] else (right, left)
            merge_partner(conn, source[0], target[0])
            merged.add(source[0])


def main():
    xlsx = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_XLSX
    if not xlsx.exists():
        raise SystemExit(f"Planilha nao encontrada: {xlsx}")
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    with conn:
        conn.executescript(
            """
            DROP TABLE IF EXISTS attachments;
            DROP TABLE IF EXISTS payments;
            DROP TABLE IF EXISTS partners;
            CREATE TABLE partners (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                cnpj TEXT,
                cnpj_digits TEXT,
                provider TEXT,
                provider_key TEXT,
                pix TEXT,
                aliases TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE payments (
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
            CREATE TABLE attachments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
                partner_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                mime_type TEXT,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                uploaded_at TEXT NOT NULL
            );
            CREATE INDEX idx_partners_search ON partners(name, cnpj_digits);
            CREATE INDEX idx_payments_partner ON payments(partner_id);
            CREATE INDEX idx_payments_status ON payments(status);
            """
        )
        total = 0
        workbook = pd.ExcelFile(xlsx)
        for sheet in workbook.sheet_names:
            df = pd.read_excel(xlsx, sheet_name=sheet)
            total += import_sheet(conn, sheet, df)
        merge_orphan_partners(conn)
        merge_similar_partners(conn)
    conn.close()
    print(f"Importados {total} pagamentos para {DB_PATH}")


if __name__ == "__main__":
    main()
