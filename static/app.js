const state = {
  selectedPartner: null,
  partners: [],
  search: "",
  periodMode: "week",
  periodDate: new Date(),
  weekTab: "",
  weekTabLabel: "",
  weekTabsLoaded: false,
  payments: [],
  partnerDetails: new Map(),
  partnerAvailability: "ativo",
  pendingAttachment: null,
  partnerSearchSeq: 0,
};
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
const monthFmt = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const pixMasks = {
  cpf: { placeholder: "000.000.000-00", mask: maskCpf },
  cnpj: { placeholder: "00.000.000/0000-00", mask: maskCnpj },
  telefone: { placeholder: "+55 (00) 00000-0000", mask: maskPhone },
  email: { placeholder: "nome@email.com", mask: (value) => value.trim().toLowerCase() },
  aleatoria: { placeholder: "Chave aleatória", mask: (value) => value.trim() },
  copia: { placeholder: "Copia e cola PIX", mask: (value) => value.trim() },
};

const staticDemoMode = !["localhost", "127.0.0.1"].includes(window.location.hostname);
const demoDb = {
  partners: [
    { id: 1, name: "B H pramiu conorcios", cnpj: "60.415.638/0001-15", cnpj_digits: "60415638000115", provider: "B H pramiu conorcios", pix_type: "cnpj", pix: "60.415.638/0001-15", availability: "ativo", aliases: "bruno bh pramiu consorcios" },
    { id: 2, name: "BEATRIZ SANTANA SILVA", cnpj: "64.946.639/0001-47", cnpj_digits: "64946639000147", provider: "64.946.639 BEATRIZ SANTANA SILVA", pix_type: "cnpj", pix: "64.946.639/0001-47", availability: "ativo", aliases: "beatriz bruno santana" },
    { id: 3, name: "Bruno Vincius de Oliveira", cnpj: "11.111.111/1111-11", cnpj_digits: "11111111111111", provider: "Bruno Vincius de Oliveira", pix_type: "cnpj", pix: "11.111.111/1111-11", availability: "ativo", aliases: "bruno vinicius oliveira" },
    { id: 4, name: "Supucaia Empreendimentos", cnpj: "45.120.780/0001-50", cnpj_digits: "45120780000150", provider: "Supucaia Empreendimentos LTDA", pix_type: "email", pix: "financeiro@supucaia.com.br", availability: "ativo", aliases: "supucaia empreendimento" },
  ],
  payments: [
    { id: 101, partner_id: 1, payment_type: "semanal", reference: "1s Junho", source_sheet: "1s Junho", nf_number: "427-1", nf_value: 6885, amount: 6885, payment_date: "2026-06-05", status: "concluido", notes: "Demo importada da planilha", attachments: [{ id: 501, original_name: "NF_BH_427-1.pdf", size: 220000 }] },
    { id: 102, partner_id: 2, payment_type: "semanal", reference: "2s Junho", source_sheet: "2s Junho", nf_number: "1182", nf_value: 32400, amount: 32400, payment_date: "2026-06-12", status: "concluido", notes: "", attachments: [{ id: 502, original_name: "NF_BEATRIZ_1182.pdf", size: 310000 }] },
    { id: 103, partner_id: 2, payment_type: "mensal", reference: "Junho", source_sheet: "Junho", nf_number: "1190", nf_value: 61570.8, amount: 61570.8, payment_date: "2026-06-30", status: "pendente", notes: "", attachments: [] },
    { id: 104, partner_id: 3, payment_type: "semanal", reference: "4s Junho", source_sheet: "4s Junho", nf_number: "123123123123123", nf_value: 1231.23, amount: 1231.23, payment_date: "2026-06-30", status: "concluido", notes: "", attachments: [{ id: 503, original_name: "H_B-427-1.JPG", size: 1400000 }] },
    { id: 105, partner_id: 4, payment_type: "semanal", reference: "1s Julho", source_sheet: "1s Julho", nf_number: "9001", nf_value: 9850, amount: 9850, payment_date: "2026-07-03", status: "pendente", notes: "", attachments: [] },
    { id: 106, partner_id: 4, payment_type: "mensal", reference: "Julho", source_sheet: "Julho", nf_number: "9002", nf_value: 14300, amount: 14300, payment_date: "2026-07-31", status: "pendente", notes: "", attachments: [] },
  ],
};

if (staticDemoMode) {
  try {
    const savedDemo = JSON.parse(localStorage.getItem("conquista-demo-db") || "null");
    if (savedDemo?.partners?.length && savedDemo?.payments?.length) {
      demoDb.partners = savedDemo.partners;
      demoDb.payments = savedDemo.payments;
    }
  } catch (error) {
    localStorage.removeItem("conquista-demo-db");
  }
}

function persistDemoDb() {
  if (!staticDemoMode) return;
  localStorage.setItem("conquista-demo-db", JSON.stringify(demoDb));
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function onlyAlphaNum(value, max = 14) {
  return String(value || "").toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, max);
}

function normalizeSearch(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function maskCnpj(value) {
  const raw = onlyAlphaNum(value, 14);
  const parts = [];
  if (raw.length > 0) parts.push(raw.slice(0, 2));
  if (raw.length > 2) parts.push(raw.slice(2, 5));
  if (raw.length > 5) parts.push(raw.slice(5, 8));
  let formatted = parts.join(".");
  if (raw.length > 8) formatted += `/${raw.slice(8, 12)}`;
  if (raw.length > 12) formatted += `-${raw.slice(12, 14)}`;
  return formatted;
}

function maskCpf(value) {
  const raw = String(value || "").replace(/\D/g, "").slice(0, 11);
  let formatted = raw.slice(0, 3);
  if (raw.length > 3) formatted += `.${raw.slice(3, 6)}`;
  if (raw.length > 6) formatted += `.${raw.slice(6, 9)}`;
  if (raw.length > 9) formatted += `-${raw.slice(9, 11)}`;
  return formatted;
}

function maskPhone(value) {
  const raw = String(value || "").replace(/\D/g, "").replace(/^55/, "").slice(0, 11);
  if (!raw) return "";
  const ddd = raw.slice(0, 2);
  const first = raw.length > 10 ? raw.slice(2, 7) : raw.slice(2, 6);
  const second = raw.length > 10 ? raw.slice(7, 11) : raw.slice(6, 10);
  let formatted = "+55";
  if (ddd) formatted += ` (${ddd}`;
  if (raw.length >= 2) formatted += ")";
  if (first) formatted += ` ${first}`;
  if (second) formatted += `-${second}`;
  return formatted;
}

function applyPixMask(input, type) {
  const config = pixMasks[type] || { placeholder: "Informe a chave PIX", mask: (value) => value.trim() };
  input.placeholder = config.placeholder;
  input.value = config.mask(input.value);
}

function bindMaskedInputs(root = document) {
  root.querySelectorAll("[data-cnpj-mask]").forEach((input) => {
    input.addEventListener("input", () => {
      input.value = maskCnpj(input.value);
    });
    input.value = maskCnpj(input.value);
  });
  root.querySelectorAll("[data-pix-type-for]").forEach((select) => {
    const input = root.querySelector(`#${select.dataset.pixTypeFor}`) || document.querySelector(`#${select.dataset.pixTypeFor}`);
    if (!input) return;
    const update = () => applyPixMask(input, select.value);
    select.addEventListener("change", update);
    input.addEventListener("input", update);
    update();
  });
}

function withPaymentPartner(payment) {
  const partner = demoDb.partners.find((item) => item.id === payment.partner_id) || {};
  return {
    ...payment,
    partner_name: partner.name || payment.partner_name,
    partner_cnpj: partner.cnpj || payment.partner_cnpj,
  };
}

function partnerStats(partner) {
  const payments = demoDb.payments.filter((payment) => payment.partner_id === partner.id);
  return {
    ...partner,
    payments_count: payments.length,
    total_paid: payments.filter((payment) => payment.status === "concluido").reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
    total_amount: payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
  };
}

function filterDemoPartners(searchParams) {
  const term = normalizeSearch(searchParams.get("q") || "");
  const digits = String(searchParams.get("q") || "").replace(/\D/g, "");
  const availability = searchParams.get("availability");
  return demoDb.partners
    .filter((partner) => !availability || partner.availability === availability)
    .filter((partner) => {
      if (!term && !digits) return true;
      const text = normalizeSearch(`${partner.name} ${partner.cnpj} ${partner.provider} ${partner.aliases}`);
      const cnpjDigits = String(partner.cnpj_digits || partner.cnpj || "").replace(/\D/g, "");
      return text.includes(term) || (digits && cnpjDigits.includes(digits));
    })
    .map(partnerStats);
}

function buildWeekTabs() {
  const labels = new Map();
  demoDb.payments.forEach((payment) => {
    if (!payment.payment_date) return;
    const date = new Date(`${payment.payment_date}T12:00:00`);
    const monthName = date.toLocaleDateString("pt-BR", { month: "long" });
    const week = Math.ceil(date.getDate() / 7);
    const label = `${week}s ${monthName.charAt(0).toUpperCase()}${monthName.slice(1)}`;
    const key = paymentWeekKey(payment);
    const current = labels.get(key) || { key, label, count: 0, total: 0, payment_date: payment.payment_date };
    current.count += 1;
    current.total += Number(payment.amount || 0);
    labels.set(key, current);
  });
  return [...labels.values()].sort((a, b) => a.payment_date.localeCompare(b.payment_date));
}

async function demoApi(path, options = {}) {
  const url = new URL(path, window.location.origin);
  const method = String(options.method || "GET").toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};

  if (url.pathname === "/api/summary") {
    const term = normalizeSearch(url.searchParams.get("q") || "");
    const payments = term ? demoDb.payments.map(withPaymentPartner).filter((payment) => paymentMatchesSearch(payment, term)) : demoDb.payments.map(withPaymentPartner);
    const partnerIds = new Set(payments.map((payment) => payment.partner_id));
    const total = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const paid = payments.filter((payment) => payment.status === "concluido").reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    return {
      summary: {
        partners: term ? partnerIds.size : demoDb.partners.length,
        total_amount: total,
        paid_amount: paid,
        open_amount: total - paid,
        weekly_amount: payments.filter((payment) => payment.payment_type === "semanal").reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
        monthly_amount: payments.filter((payment) => payment.payment_type === "mensal").reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
      },
      recent: [...payments].sort((a, b) => b.payment_date.localeCompare(a.payment_date)).slice(0, 6),
    };
  }

  if (url.pathname === "/api/week-tabs") return { tabs: buildWeekTabs() };
  if (url.pathname === "/api/payments" && method === "GET") {
    const term = normalizeSearch(url.searchParams.get("q") || "");
    const status = url.searchParams.get("status") || "";
    const payments = demoDb.payments
      .map(withPaymentPartner)
      .filter((payment) => !term || paymentMatchesSearch(payment, term))
      .filter((payment) => !status || payment.status === status);
    return { payments };
  }
  if (url.pathname === "/api/payments" && method === "POST") {
    const partner = demoDb.partners.find((item) => item.id === Number(body.partner_id));
    const attachment = body.attachment?.name ? [{ id: Date.now() + 1, original_name: body.attachment.name, size: body.attachment.size || 0 }] : [];
    demoDb.payments.push({
      id: Date.now(),
      partner_id: Number(body.partner_id),
      payment_type: body.payment_type,
      reference: body.reference,
      source_sheet: body.reference,
      nf_number: body.nf_number,
      nf_value: Number(body.nf_value || 0),
      amount: Number(body.amount || 0),
      payment_date: body.payment_date,
      status: body.status,
      notes: body.notes,
      attachments: attachment,
      partner_name: partner?.name,
      partner_cnpj: partner?.cnpj,
    });
    persistDemoDb();
    return { ok: true };
  }

  if (url.pathname === "/api/partners" && method === "GET") return { partners: filterDemoPartners(url.searchParams) };
  if (url.pathname === "/api/partners" && method === "POST") {
    const partner = { id: Date.now(), aliases: body.name, ...body, cnpj_digits: String(body.cnpj || "").replace(/\D/g, "") };
    demoDb.partners.push(partner);
    persistDemoDb();
    return { partner: partnerStats(partner) };
  }

  const partnerMatch = url.pathname.match(/^\/api\/partners\/(\d+)$/);
  if (partnerMatch) {
    const id = Number(partnerMatch[1]);
    const partnerIndex = demoDb.partners.findIndex((partner) => partner.id === id);
    if (partnerIndex < 0) throw new Error("Parceiro nao encontrado.");
    if (method === "DELETE") {
      demoDb.partners.splice(partnerIndex, 1);
      demoDb.payments = demoDb.payments.filter((payment) => payment.partner_id !== id);
      persistDemoDb();
      return { ok: true };
    }
    if (method === "PUT") {
      demoDb.partners[partnerIndex] = { ...demoDb.partners[partnerIndex], ...body, cnpj_digits: String(body.cnpj || "").replace(/\D/g, "") };
      persistDemoDb();
      return { partner: partnerStats(demoDb.partners[partnerIndex]) };
    }
    const partner = partnerStats(demoDb.partners[partnerIndex]);
    const payments = demoDb.payments.filter((payment) => payment.partner_id === id).map(withPaymentPartner);
    return { partner, payments, attachments: payments.flatMap((payment) => payment.attachments || []) };
  }

  const paymentMatch = url.pathname.match(/^\/api\/payments\/(\d+)$/);
  if (paymentMatch && method === "PUT") {
    const index = demoDb.payments.findIndex((payment) => payment.id === Number(paymentMatch[1]));
    if (index < 0) throw new Error("Pagamento nao encontrado.");
    demoDb.payments[index] = { ...demoDb.payments[index], ...body, nf_value: Number(body.nf_value || 0), amount: Number(body.amount || 0) };
    persistDemoDb();
    return { payment: withPaymentPartner(demoDb.payments[index]) };
  }

  const attachmentMatch = url.pathname.match(/^\/api\/attachments\/(\d+)$/);
  if (attachmentMatch && method === "DELETE") {
    const id = Number(attachmentMatch[1]);
    demoDb.payments.forEach((payment) => {
      payment.attachments = (payment.attachments || []).filter((file) => file.id !== id);
    });
    persistDemoDb();
    return { ok: true };
  }

  throw new Error("Recurso indisponivel na versao demo.");
}

async function api(path, options = {}) {
  if (staticDemoMode) return demoApi(path, options);
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Erro ao processar solicitação.");
  return data;
}

function parseMoney(value) {
  return Number(String(value || "0").replace(/[R$\s.]/g, "").replace(",", ".")) || 0;
}

function formatMoneyInput(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const negative = text.includes("-");
  const digits = text.replace(/\D/g, "");
  if (!digits) return "";
  const number = Number(digits) / 100;
  const formatted = money.format(number);
  return negative ? `-${formatted}` : formatted;
}

function bindMoneyInputs(root = document) {
  root.querySelectorAll("[data-money]").forEach((input) => {
    const format = () => {
      input.value = formatMoneyInput(input.value);
    };
    input.addEventListener("input", format);
    input.addEventListener("blur", format);
    if (input.value) input.value = formatMoneyInput(input.value);
  });
}

function formatDate(value) {
  if (!value) return "-";
  return String(value).slice(0, 10);
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function startOfWeek(date) {
  const base = startOfDay(date);
  const day = base.getDay() || 7;
  base.setDate(base.getDate() - day + 1);
  return base;
}

function addPeriod(date, mode, amount) {
  const next = new Date(date);
  if (mode === "week") next.setDate(next.getDate() + amount * 7);
  if (mode === "month") next.setMonth(next.getMonth() + amount);
  if (mode === "year") next.setFullYear(next.getFullYear() + amount);
  return next;
}

function periodBounds(date, mode) {
  if (mode === "week") {
    const start = startOfWeek(date);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { start, end };
  }
  if (mode === "month") {
    return {
      start: new Date(date.getFullYear(), date.getMonth(), 1),
      end: new Date(date.getFullYear(), date.getMonth() + 1, 0),
    };
  }
  return {
    start: new Date(date.getFullYear(), 0, 1),
    end: new Date(date.getFullYear(), 11, 31),
  };
}

function periodText() {
  const { start, end } = periodBounds(state.periodDate, state.periodMode);
  if (state.periodMode === "week") return `${dateFmt.format(start)} até ${dateFmt.format(end)}`;
  if (state.periodMode === "month") return monthFmt.format(state.periodDate);
  return String(state.periodDate.getFullYear());
}

function updatePeriodHeader() {
  $("#periodLabel").textContent = state.weekTab ? `Semana selecionada: ${state.weekTabLabel}` : periodText();
  $$("[data-period-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.periodMode === state.periodMode);
  });
  $$(".week-tab").forEach((button) => {
    button.classList.toggle("active", (button.dataset.weekTab || "") === state.weekTab);
  });
}

function dateFromPayment(payment) {
  const direct = String(payment.payment_date || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(direct)) {
    return startOfDay(new Date(`${direct.slice(0, 10)}T12:00:00`));
  }
  const directDigits = direct.replace(/\D+/g, "");
  if (directDigits.length === 8) {
    const day = Number(directDigits.slice(0, 2));
    const month = Number(directDigits.slice(2, 4)) - 1;
    const year = Number(directDigits.slice(4, 8));
    if (day >= 1 && day <= 31 && month >= 0 && month <= 11) {
      return new Date(year, month, day);
    }
  }

  const text = `${payment.source_sheet || ""} ${payment.reference || ""}`;
  const match = text.match(/(?:^|\D)(\d{2})(\d{2})(?:\D|$)/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]) - 1;
    if (day >= 1 && day <= 31 && month >= 0 && month <= 11) {
      return new Date(2026, month, day);
    }
  }
  return null;
}

function inCurrentPeriod(payment) {
  if (state.weekTab) return paymentWeekKey(payment) === state.weekTab;
  const date = dateFromPayment(payment);
  if (!date) return true;
  const { start, end } = periodBounds(state.periodDate, state.periodMode);
  return date >= start && date <= end;
}

function paymentMatchesSearch(payment, forcedTerm = "") {
  const term = forcedTerm || normalizeSearch(state.search);
  if (!term) return true;
  const source = [
    payment.partner_name,
    payment.partner_cnpj,
    payment.nf_number,
    payment.reference,
    payment.source_sheet,
    payment.payment_type,
    payment.status,
  ].join(" ");
  const text = normalizeSearch(source);
  const digits = String(state.search || forcedTerm || "").replace(/\D/g, "");
  const cnpjDigits = String(payment.partner_cnpj || "").replace(/\D/g, "");
  return text.includes(term) || (digits && cnpjDigits.includes(digits));
}

function paymentWeekKey(payment) {
  const date = dateFromPayment(payment);
  if (!date) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function paymentWeekLabel(payment) {
  const text = payment.source_sheet || payment.reference || "";
  const match = text.match(/\b([1-5])\s*s(?:emana)?\s+(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/i);
  if (!match && payment.source_sheet) return paymentWeekLabel({ source_sheet: "", reference: payment.reference });
  if (!match) return "";
  const month = match[2].toLowerCase().replace("marco", "março");
  return `${match[1]}s ${month.charAt(0).toUpperCase()}${month.slice(1)}`;
}

function setView(id) {
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === id));
  $$(".nav").forEach((button) => button.classList.toggle("active", button.dataset.view === id));
  if (id === "dashboard") loadSummary();
  if (id === "parceiros") loadPartners();
  if (id === "pagamentos") loadPayments();
}

async function loadSummary() {
  const params = new URLSearchParams();
  if (state.search) params.set("q", state.search);
  const { summary, recent } = await api(`/api/summary?${params}`);
  const visibleRecent = recent.filter((item) => paymentMatchesSearch(item));
  $("#mPartners").textContent = summary.partners;
  $("#mTotal").textContent = money.format(summary.total_amount);
  $("#mPaid").textContent = money.format(summary.paid_amount);
  $("#mOpen").textContent = money.format(summary.open_amount);
  $("#mWeekly").textContent = money.format(summary.weekly_amount);
  $("#mMonthly").textContent = money.format(summary.monthly_amount);
  $("#recentList").innerHTML = visibleRecent.map((item) => `
    <div class="item">
      <div>
        <strong>${item.partner_name}</strong>
        <small>${item.source_sheet || "Manual"} · NF ${item.nf_number || "-"} · ${item.reference || "-"}</small>
      </div>
      <div>
        <strong>${money.format(item.amount || 0)}</strong>
        <span class="badge ${item.status}">${item.status}</span>
      </div>
    </div>
  `).join("") || `<p class="muted">Nenhum lançamento ainda.</p>`;
}

async function searchPartners(term) {
  const { partners } = await api(`/api/partners?q=${encodeURIComponent(term || "")}`);
  const cleanTerm = normalizeSearch(term);
  const digitTerm = String(term || "").replace(/\D/g, "");
  const filtered = cleanTerm || digitTerm
    ? partners.filter((partner) => {
        const visibleSearch = normalizeSearch(`${partner.name || ""} ${partner.cnpj || ""} ${partner.provider || ""} ${partner.aliases || ""}`);
        const cnpjDigits = String(partner.cnpj_digits || partner.cnpj || "").replace(/\D/g, "");
        const textMatches = cleanTerm && visibleSearch.includes(cleanTerm);
        return textMatches || (digitTerm && cnpjDigits.includes(digitTerm));
      })
    : partners;
  filtered.sort((a, b) => {
    const aName = normalizeSearch(a.name);
    const bName = normalizeSearch(b.name);
    const aScore = aName === cleanTerm ? 0 : aName.startsWith(cleanTerm) ? 1 : aName.includes(cleanTerm) ? 2 : 3;
    const bScore = bName === cleanTerm ? 0 : bName.startsWith(cleanTerm) ? 1 : bName.includes(cleanTerm) ? 2 : 3;
    return aScore - bScore || aName.localeCompare(bName);
  });
  state.partners = filtered;
  return filtered;
}

function selectPartner(partner) {
  state.selectedPartner = partner;
  $("#selectedPartner").innerHTML = `<strong>${partner.name}</strong><br><span>${partner.cnpj || "Sem CNPJ"} · ${partner.provider || "Prestador não informado"}</span>`;
  $("#partnerSuggestions").innerHTML = "";
  $("#partnerSearch").value = partner.name;
}

async function loadPartners() {
  const term = $("#partnerListSearch").value || state.search;
  const availability = $("#partnerAvailabilityFilter")?.value ?? state.partnerAvailability;
  state.partnerAvailability = availability;
  const params = new URLSearchParams();
  if (term) params.set("q", term);
  if (availability) params.set("availability", availability);
  const { partners } = await api(`/api/partners?${params}`);
  state.partners = partners;
  $("#partnerList").innerHTML = partners.map((partner) => `
    <div class="row partner-row">
      <div><strong>${partner.name}</strong><br><small>${partner.provider || "Razão social não informada"}</small></div>
      <div><span class="cell-label">CNPJ</span><span class="cell-value">${partner.cnpj || "-"}</span></div>
      <div><span class="cell-label">Pago</span><span class="cell-value">${money.format(partner.total_paid || 0)}</span></div>
      <div><span class="cell-label">Disponibilidade</span><span class="badge ${partner.availability || "ativo"}">${partner.availability || "ativo"}</span><small>${partner.payments_count || 0} lançamento(s)</small></div>
      <div class="row-actions">
        <button class="row-action" data-partner="${partner.id}">Pagamentos</button>
        <button class="ghost-action" data-edit-partner="${partner.id}">Editar</button>
        <button class="danger-action" data-delete-partner="${partner.id}" data-partner-name="${esc(partner.name)}" data-payment-count="${partner.payments_count || 0}">Excluir</button>
      </div>
    </div>
  `).join("") || `<p class="muted">Nenhum parceiro encontrado.</p>`;
}

async function loadPayments() {
  await loadWeekTabs();
  updatePeriodHeader();
  const params = new URLSearchParams();
  if (state.search) params.set("q", state.search);
  if ($("#statusFilter").value) params.set("status", $("#statusFilter").value);
  const { payments } = await api(`/api/payments?${params}`);
  state.payments = payments;
  const hasSearch = Boolean(normalizeSearch(state.search));
  const filtered = payments
    .filter((payment) => paymentMatchesSearch(payment))
    .filter((payment) => hasSearch ? true : inCurrentPeriod(payment));
  const total = filtered.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
  const scope = state.weekTab ? state.weekTabLabel : "período";
  $("#paymentTotal").innerHTML = `<span>${filtered.length} lançamento(s) em ${scope}</span><strong>${money.format(total)}</strong>`;
  $("#paymentList").innerHTML = filtered.map((payment) => `
    <div class="row">
      <div><strong>${payment.partner_name}</strong><br><small>${formatPaymentPeriod(payment)} · ${payment.reference || "-"} · ${payment.source_sheet || "Manual"}</small></div>
      <div><span class="cell-label">NF</span><span class="cell-value">${payment.nf_number || "-"}</span></div>
      <div><span class="cell-label">Valor</span><span class="cell-value">${money.format(payment.amount || 0)}</span></div>
      <div><span class="cell-label">Status</span><span class="badge ${payment.status}">${payment.status}</span></div>
      <div class="row-actions">
        <button data-partner="${payment.partner_id}">${payment.attachment_count ? `${payment.attachment_count} anexo(s)` : "Detalhes"}</button>
        <button class="ghost-action" data-edit-payment="${payment.id}">Editar</button>
      </div>
    </div>
  `).join("") || `<p class="muted">Nenhum pagamento encontrado.</p>`;
}

function formatPaymentPeriod(payment) {
  const date = dateFromPayment(payment);
  return date ? dateFmt.format(date) : "Sem data";
}

function formatIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return "";
  return dateFmt.format(new Date(`${value}T12:00:00`));
}

async function loadWeekTabs() {
  if (state.weekTabsLoaded) return;
  const { tabs } = await api("/api/week-tabs");
  $("#weekTabs").innerHTML = [
    `<button type="button" class="week-tab active" data-week-tab="">Calendário<span>sem filtro</span></button>`,
    ...tabs.map((tab) => `
      <button type="button" class="week-tab" data-week-tab="${tab.key}" data-week-label="${tab.label}">
        ${tab.label}<span>${formatIsoDate(tab.key)} · ${tab.count} · ${money.format(tab.total || 0)}</span>
      </button>
    `),
  ].join("");
  state.weekTabsLoaded = true;
}

async function openPartner(id) {
  const { partner, payments, attachments } = await api(`/api/partners/${id}`);
  state.partnerDetails.set(String(partner.id), { partner, payments, attachments });
  const orderedPayments = [...payments].sort((a, b) => {
    const dateA = dateFromPayment(a)?.getTime() || 0;
    const dateB = dateFromPayment(b)?.getTime() || 0;
    return dateB - dateA || b.id - a.id;
  });
  const total = orderedPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
  const paid = orderedPayments
    .filter((payment) => payment.status === "concluido")
    .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
  const open = orderedPayments
    .filter((payment) => payment.status !== "concluido")
    .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
  $("#dialogTitle").textContent = partner.name;
  $("#partnerDetail").innerHTML = `
    <div class="detail-grid">
      <div><span class="muted">CNPJ</span><strong>${partner.cnpj || "-"}</strong></div>
      <div><span class="muted">Razão Social</span><strong>${partner.provider || "-"}</strong></div>
      <div><span class="muted">PIX</span><strong>${partner.pix_type ? `${partner.pix_type} · ` : ""}${partner.pix || "-"}</strong></div>
      <div><span class="muted">Disponibilidade</span><strong><span class="badge ${partner.availability || "ativo"}">${partner.availability || "ativo"}</span></strong></div>
    </div>
    <div class="actions detail-actions">
      <button type="button" class="primary small" data-edit-partner="${partner.id}">Editar parceiro</button>
    </div>
    <div class="partner-summary">
      <div><span>Total lançado</span><strong>${money.format(total)}</strong></div>
      <div><span>Concluído</span><strong>${money.format(paid)}</strong></div>
      <div><span>Em aberto</span><strong>${money.format(open)}</strong></div>
      <div><span>Anexos</span><strong>${attachments.length}</strong></div>
    </div>
    <h2 style="margin-top:18px">Histórico</h2>
    <div class="list">
      ${orderedPayments.map((payment) => `
        <div class="item payment-line">
          <div><strong>${payment.reference || payment.source_sheet || "Sem referência"}</strong><small>NF ${payment.nf_number || "-"} · ${formatDate(payment.payment_date)}</small></div>
          <div><span class="cell-label">Valor</span><strong>${money.format(payment.amount || 0)}</strong></div>
          <div><span class="badge ${payment.status}">${payment.status}</span></div>
          <button type="button" class="ghost-action" data-edit-payment="${payment.id}">Editar</button>
          <div class="payment-attachments">
            ${(payment.attachments || []).map((file) => `
              <div class="attachment-item">
                <div><strong>${file.original_name}</strong><small>Anexo deste lançamento</small></div>
                <div class="attachment-actions">
                  <a class="ghost-action" href="/api/attachments/${file.id}/download" target="_blank">Visualizar</a>
                  <a class="ghost-action" href="/api/attachments/${file.id}/download" download="${esc(file.original_name)}">Baixar</a>
                  <button type="button" class="danger-action" data-delete-attachment="${file.id}" data-partner-id="${partner.id}">Remover</button>
                </div>
              </div>
            `).join("") || `<small class="muted">Nenhum anexo neste lançamento.</small>`}
          </div>
        </div>
      `).join("")}
    </div>
  `;
  if (!$("#partnerDialog").open) $("#partnerDialog").showModal();
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function setAttachmentProgress(percent, visible = true) {
  $("#attachmentProgress").classList.toggle("hidden", !visible);
  $("#attachmentBar").value = percent;
  $("#attachmentPercent").textContent = `${percent}%`;
}

function renderAttachmentPreview() {
  const box = $("#attachmentPreview");
  const attachment = state.pendingAttachment;
  if (!attachment) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = `
    <div>
      <strong>${esc(attachment.name)}</strong>
      <small>${formatBytes(attachment.size)} · pronto para salvar</small>
    </div>
    <div class="attachment-actions">
      <a class="ghost-action" href="${attachment.url}" target="_blank">Visualizar</a>
      <a class="ghost-action" href="${attachment.url}" download="${esc(attachment.name)}">Baixar</a>
      <button type="button" class="danger-action" id="removePendingAttachment">Remover</button>
    </div>
  `;
}

function clearPendingAttachment() {
  if (state.pendingAttachment?.url) URL.revokeObjectURL(state.pendingAttachment.url);
  state.pendingAttachment = null;
  $("#attachment").value = "";
  setAttachmentProgress(0, false);
  renderAttachmentPreview();
}

function readAttachment(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable) {
        setAttachmentProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    reader.onload = () => {
      setAttachmentProgress(100);
      resolve({
        name: file.name,
        type: file.type,
        size: file.size,
        data: reader.result,
        url: URL.createObjectURL(file),
      });
    };
    reader.onerror = reject;
    setAttachmentProgress(0);
    reader.readAsDataURL(file);
  });
}

async function handleAttachmentChange(event) {
  const file = event.target.files[0];
  if (!file) {
    clearPendingAttachment();
    return;
  }
  clearPendingAttachment();
  try {
    state.pendingAttachment = await readAttachment(file);
    renderAttachmentPreview();
    setTimeout(() => setAttachmentProgress(100, false), 650);
  } catch (error) {
    $("#formMessage").textContent = "Não foi possível carregar o anexo.";
    clearPendingAttachment();
  }
}

async function savePayment(event) {
  event.preventDefault();
  if (!state.selectedPartner?.id) {
    $("#formMessage").textContent = "Selecione ou cadastre um parceiro antes de salvar.";
    return;
  }
  if (!state.pendingAttachment?.data) {
    $("#formMessage").textContent = "Anexe a NF antes de salvar o lançamento.";
    return;
  }
  $("#formMessage").textContent = "Salvando...";
  try {
    const payload = {
      partner_id: state.selectedPartner?.id,
      payment_type: $("#paymentType").value,
      reference: $("#reference").value,
      nf_number: $("#nfNumber").value,
      nf_value: parseMoney($("#nfValue").value),
      amount: parseMoney($("#amount").value),
      payment_date: $("#paymentDate").value,
      status: $("#status").value,
      notes: $("#notes").value,
      attachment: state.pendingAttachment,
    };
    await api("/api/payments", { method: "POST", body: JSON.stringify(payload) });
    $("#paymentForm").reset();
    state.selectedPartner = null;
    clearPendingAttachment();
    $("#selectedPartner").textContent = "Nenhum parceiro selecionado";
    $("#formMessage").textContent = "Pagamento salvo.";
    await loadSummary();
  } catch (error) {
    $("#formMessage").textContent = error.message;
  }
}

async function savePartner() {
  const partner = await api("/api/partners", {
    method: "POST",
    body: JSON.stringify({
      name: $("#newName").value,
      cnpj: $("#newCnpj").value,
      provider: $("#newProvider").value,
      pix_type: $("#newPixType").value,
      pix: $("#newPix").value,
      availability: $("#newAvailability").value,
    }),
  });
  selectPartner(partner.partner);
  $("#newPartnerBox").classList.add("hidden");
}

function findPartnerById(id) {
  const detail = state.partnerDetails.get(String(id));
  if (detail) return detail.partner;
  return state.partners.find((partner) => String(partner.id) === String(id));
}

function findPaymentById(id) {
  for (const detail of state.partnerDetails.values()) {
    const found = detail.payments.find((payment) => String(payment.id) === String(id));
    if (found) return found;
  }
  return state.payments.find((payment) => String(payment.id) === String(id));
}

function openEditPartner(id) {
  const partner = findPartnerById(id);
  if (!partner) return;
  $("#editTitle").textContent = "Editar parceiro";
  $("#editForm").innerHTML = `
    <input type="hidden" id="editKind" value="partner">
    <input type="hidden" id="editId" value="${partner.id}">
    <label><span>Nome</span><input id="editPartnerName" value="${esc(partner.name)}" required></label>
    <label><span>CNPJ</span><input id="editPartnerCnpj" data-cnpj-mask value="${esc(partner.cnpj)}"></label>
    <label class="full"><span>Razão Social</span><input id="editPartnerProvider" value="${esc(partner.provider)}"></label>
    <label><span>Tipo de chave PIX</span><select id="editPartnerPixType" data-pix-type-for="editPartnerPix"><option value="">Selecione</option><option value="cpf">CPF</option><option value="cnpj">CNPJ</option><option value="email">E-mail</option><option value="telefone">Telefone</option><option value="aleatoria">Chave aleatória</option><option value="copia">Copia e cola</option></select></label>
    <label><span>Chave PIX</span><input id="editPartnerPix" value="${esc(partner.pix)}"></label>
    <label><span>Disponibilidade</span><select id="editPartnerAvailability"><option value="ativo">Ativo</option><option value="inativo">Inativo</option></select></label>
    <label><span>Aliases de busca</span><input id="editPartnerAliases" value="${esc(partner.aliases || partner.name)}"></label>
    <div class="actions full"><button class="primary" type="submit">Salvar alterações</button><span id="editMessage"></span></div>
  `;
  $("#editPartnerPixType").value = partner.pix_type || "";
  $("#editPartnerAvailability").value = partner.availability || "ativo";
  bindMaskedInputs($("#editForm"));
  $("#editDialog").showModal();
}

function openCreatePartner(context = "list") {
  $("#editTitle").textContent = "Novo parceiro";
  $("#editForm").innerHTML = `
    <input type="hidden" id="editKind" value="partner-create">
    <input type="hidden" id="editContext" value="${context}">
    <label><span>Nome *</span><input id="editPartnerName" required></label>
    <label><span>CNPJ *</span><input id="editPartnerCnpj" data-cnpj-mask placeholder="00.000.000/0000-00" required></label>
    <label class="full"><span>Razão Social *</span><input id="editPartnerProvider" required></label>
    <label><span>Tipo de chave PIX *</span><select id="editPartnerPixType" data-pix-type-for="editPartnerPix" required><option value="">Selecione</option><option value="cpf">CPF</option><option value="cnpj">CNPJ</option><option value="email">E-mail</option><option value="telefone">Telefone</option><option value="aleatoria">Chave aleatória</option><option value="copia">Copia e cola</option></select></label>
    <label><span>Chave PIX *</span><input id="editPartnerPix" required></label>
    <label><span>Disponibilidade</span><select id="editPartnerAvailability"><option value="ativo">Ativo</option><option value="inativo">Inativo</option></select></label>
    <label><span>Aliases de busca</span><input id="editPartnerAliases"></label>
    <div class="actions full"><button class="primary" type="submit">Salvar parceiro</button><span id="editMessage"></span></div>
  `;
  bindMaskedInputs($("#editForm"));
  $("#editDialog").showModal();
}

function openEditPayment(id) {
  const payment = findPaymentById(id);
  if (!payment) return;
  $("#editTitle").textContent = "Editar lançamento";
  $("#editForm").innerHTML = `
    <input type="hidden" id="editKind" value="payment">
    <input type="hidden" id="editId" value="${payment.id}">
    <input type="hidden" id="editPaymentPartnerId" value="${payment.partner_id}">
    <label><span>Rotina</span><select id="editPaymentType"><option value="semanal">Semanal</option><option value="mensal">Mensal</option></select></label>
    <label><span>Status</span><select id="editPaymentStatus"><option value="pendente">Pendente</option><option value="concluido">Concluído</option></select></label>
    <label><span>Referência</span><input id="editPaymentReference" value="${esc(payment.reference)}"></label>
    <label><span>Número da NF</span><input id="editPaymentNf" value="${esc(payment.nf_number)}"></label>
    <label><span>Valor da NF</span><input id="editPaymentNfValue" data-money value="${esc(money.format(payment.nf_value || 0))}" inputmode="decimal"></label>
    <label><span>Valor a pagar</span><input id="editPaymentAmount" data-money value="${esc(money.format(payment.amount || 0))}" inputmode="decimal"></label>
    <label><span>Data de pagamento</span><input id="editPaymentDate" type="date" value="${formatDateInput(payment.payment_date)}"></label>
    <label><span>Chave PIX</span><input id="editPaymentPix" value="${esc(payment.pix)}"></label>
    <div class="full attachment-field compact-attachment">
      <span>Anexar nova NF</span>
      <label class="file-button" for="editPaymentAttachment">Selecionar arquivo</label>
      <input id="editPaymentAttachment" type="file" accept=".pdf,.png,.jpg,.jpeg,.xml">
      <small id="editAttachmentName" class="muted">Nenhum arquivo selecionado</small>
    </div>
    <label class="full"><span>Observações</span><textarea id="editPaymentNotes" rows="3">${esc(payment.notes)}</textarea></label>
    <div class="actions full edit-actions"><button class="primary" type="submit">Salvar edição</button><span id="editMessage"></span></div>
  `;
  $("#editPaymentType").value = payment.payment_type || "semanal";
  $("#editPaymentStatus").value = payment.status || "pendente";
  $("#editPaymentAttachment").addEventListener("change", (event) => {
    const file = event.target.files[0];
    $("#editAttachmentName").textContent = file ? file.name : "Nenhum arquivo selecionado";
  });
  bindMoneyInputs($("#editForm"));
  $("#editDialog").showModal();
}

function formatDateInput(value) {
  const text = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const date = dateFromPayment({ payment_date: value });
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function saveEdit(event) {
  event.preventDefault();
  $("#editMessage").textContent = "Salvando...";
  const kind = $("#editKind").value;
  const id = $("#editId")?.value;
  let editedPaymentPartnerId = "";
  try {
    if (kind === "partner" || kind === "partner-create") {
      const payload = {
        name: $("#editPartnerName").value,
        cnpj: $("#editPartnerCnpj").value,
        provider: $("#editPartnerProvider").value,
        pix_type: $("#editPartnerPixType").value,
        pix: $("#editPartnerPix").value,
        availability: $("#editPartnerAvailability").value,
        aliases: $("#editPartnerAliases").value || $("#editPartnerName").value,
      };
      const saved = await api(kind === "partner" ? `/api/partners/${id}` : "/api/partners", {
        method: kind === "partner" ? "PUT" : "POST",
        body: JSON.stringify({
          ...payload,
        }),
      });
      if (kind === "partner-create" && $("#editContext")?.value === "payment" && saved.partner) {
        selectPartner(saved.partner);
      }
    } else {
      const file = $("#editPaymentAttachment").files[0];
      editedPaymentPartnerId = $("#editPaymentPartnerId").value;
      await api(`/api/payments/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          partner_id: $("#editPaymentPartnerId").value,
          payment_type: $("#editPaymentType").value,
          status: $("#editPaymentStatus").value,
          reference: $("#editPaymentReference").value,
          nf_number: $("#editPaymentNf").value,
          nf_value: parseMoney($("#editPaymentNfValue").value),
          amount: parseMoney($("#editPaymentAmount").value),
          payment_date: $("#editPaymentDate").value,
          pix: $("#editPaymentPix").value,
          notes: $("#editPaymentNotes").value,
          attachment: await fileToBase64(file),
        }),
      });
    }
    $("#editMessage").textContent = "Salvo.";
    $("#editDialog").close();
    state.weekTabsLoaded = false;
    state.partnerDetails.clear();
    if (editedPaymentPartnerId && $("#partnerDialog").open) {
      await openPartner(editedPaymentPartnerId);
    }
    await refreshActiveView();
  } catch (error) {
    $("#editMessage").textContent = error.message;
  }
}

function refreshActiveView() {
  if ($("#pagamentos").classList.contains("active")) loadPayments();
  if ($("#parceiros").classList.contains("active")) loadPartners();
  if ($("#dashboard").classList.contains("active")) loadSummary();
}

function askConfirm({ title, text, actionText = "Excluir" }) {
  return new Promise((resolve) => {
    $("#confirmTitle").textContent = title;
    $("#confirmText").textContent = text;
    $("#acceptConfirm").textContent = actionText;
    $("#confirmDialog").showModal();

    const finish = (value) => {
      $("#confirmDialog").close();
      $("#acceptConfirm").removeEventListener("click", accept);
      $("#cancelConfirm").removeEventListener("click", cancel);
      $("#closeConfirmDialog").removeEventListener("click", cancel);
      resolve(value);
    };
    const accept = () => finish(true);
    const cancel = () => finish(false);

    $("#acceptConfirm").addEventListener("click", accept);
    $("#cancelConfirm").addEventListener("click", cancel);
    $("#closeConfirmDialog").addEventListener("click", cancel);
  });
}

async function removePartner(id, name, paymentCount) {
  const text = paymentCount
    ? `Excluir "${name || "parceiro selecionado"}"? Este parceiro tem ${paymentCount} lançamento(s). Os pagamentos e anexos vinculados também serão removidos. Essa ação não pode ser desfeita.`
    : `Excluir "${name || "parceiro selecionado"}"? Essa ação não pode ser desfeita.`;
  const ok = await askConfirm({ title: "Excluir parceiro", text });
  if (!ok) return;
  await api(`/api/partners/${id}`, { method: "DELETE" });
  state.partnerDetails.delete(String(id));
  await loadPartners();
  await loadSummary();
}

async function removeAttachment(id, partnerId) {
  const ok = await askConfirm({
    title: "Remover anexo",
    text: "Remover este anexo do lançamento? Essa ação não pode ser desfeita.",
    actionText: "Remover",
  });
  if (!ok) return;
  await api(`/api/attachments/${id}`, { method: "DELETE" });
  state.partnerDetails.delete(String(partnerId));
  await openPartner(partnerId);
  await refreshActiveView();
}

function debounce(fn, delay = 180) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function bindEvents() {
  applySavedTheme();
  bindMaskedInputs();
  bindMoneyInputs();
  $$(".nav").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
  $$("[data-go]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.go)));
  $("#globalSearch").addEventListener("input", debounce((event) => {
    state.search = event.target.value;
    if ($("#partnerListSearch")) $("#partnerListSearch").value = state.search;
    refreshActiveView();
  }));
  $("#partnerSearch").addEventListener("input", async (event) => {
    const term = event.target.value;
    const seq = ++state.partnerSearchSeq;
    if (term.length < 2) {
      $("#partnerSuggestions").innerHTML = "";
      return;
    }
    const partners = await searchPartners(term);
    if (seq !== state.partnerSearchSeq || $("#partnerSearch").value !== term) return;
    $("#partnerSuggestions").innerHTML = partners.slice(0, 8).map((partner) => `
      <div class="option" data-pick="${partner.id}"><strong>${partner.name}</strong><br><small>${partner.cnpj || ""} ${partner.provider || ""}</small></div>
    `).join("");
  });
  $("#partnerSuggestions").addEventListener("click", (event) => {
    const option = event.target.closest("[data-pick]");
    if (!option) return;
    selectPartner(state.partners.find((partner) => partner.id == option.dataset.pick));
  });
  $("#togglePartner").addEventListener("click", () => openCreatePartner("payment"));
  $("#paymentForm").addEventListener("submit", savePayment);
  $("#partnerListSearch").addEventListener("input", debounce((event) => {
    state.search = event.target.value;
    $("#globalSearch").value = state.search;
    loadPartners();
  }));
  $("#partnerAvailabilityFilter").addEventListener("change", (event) => {
    state.partnerAvailability = event.target.value;
    loadPartners();
  });
  $("#createPartnerFromList").addEventListener("click", () => openCreatePartner("list"));
  $("#exportPartners").addEventListener("click", () => {
    const params = new URLSearchParams();
    const term = $("#partnerListSearch").value || state.search;
    if (term) params.set("q", term);
    if ($("#partnerAvailabilityFilter").value) params.set("availability", $("#partnerAvailabilityFilter").value);
    window.location.href = `/api/partners/export?${params}`;
  });
  $("#statusFilter").addEventListener("change", loadPayments);
  $$("[data-period-mode]").forEach((button) => button.addEventListener("click", () => {
    state.periodMode = button.dataset.periodMode;
    state.weekTab = "";
    state.weekTabLabel = "";
    loadPayments();
  }));
  $("#prevPeriod").addEventListener("click", () => {
    state.weekTab = "";
    state.weekTabLabel = "";
    state.periodDate = addPeriod(state.periodDate, state.periodMode, -1);
    loadPayments();
  });
  $("#todayPeriod").addEventListener("click", () => {
    state.weekTab = "";
    state.weekTabLabel = "";
    state.periodDate = new Date();
    loadPayments();
  });
  $("#nextPeriod").addEventListener("click", () => {
    state.weekTab = "";
    state.weekTabLabel = "";
    state.periodDate = addPeriod(state.periodDate, state.periodMode, 1);
    loadPayments();
  });
  $("#weekTabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-week-tab]");
    if (!tab) return;
    state.weekTab = tab.dataset.weekTab || "";
    state.weekTabLabel = tab.dataset.weekLabel || "Calendário";
    loadPayments();
  });
  document.body.addEventListener("click", (event) => {
    if (event.target.closest("#removePendingAttachment")) {
      clearPendingAttachment();
      return;
    }
    const editPartner = event.target.closest("[data-edit-partner]");
    if (editPartner) {
      event.preventDefault();
      event.stopPropagation();
      openEditPartner(editPartner.dataset.editPartner);
      return;
    }
    const editPayment = event.target.closest("[data-edit-payment]");
    if (editPayment) {
      event.preventDefault();
      event.stopPropagation();
      openEditPayment(editPayment.dataset.editPayment);
      return;
    }
    const deletePartner = event.target.closest("[data-delete-partner]");
    if (deletePartner) {
      event.preventDefault();
      event.stopPropagation();
      removePartner(deletePartner.dataset.deletePartner, deletePartner.dataset.partnerName, Number(deletePartner.dataset.paymentCount || 0));
      return;
    }
    const deleteAttachment = event.target.closest("[data-delete-attachment]");
    if (deleteAttachment) {
      event.preventDefault();
      event.stopPropagation();
      removeAttachment(deleteAttachment.dataset.deleteAttachment, deleteAttachment.dataset.partnerId);
      return;
    }
    const button = event.target.closest("[data-partner]");
    if (button) openPartner(button.dataset.partner);
  });
  $("#closeDialog").addEventListener("click", () => $("#partnerDialog").close());
  $("#closeEditDialog").addEventListener("click", () => $("#editDialog").close());
  $("#editForm").addEventListener("submit", saveEdit);
  $("#themeToggle").addEventListener("click", toggleTheme);
  $("#attachment").addEventListener("change", handleAttachmentChange);
}

function applySavedTheme() {
  const theme = localStorage.getItem("conquista-theme") || "light";
  document.body.classList.toggle("dark", theme === "dark");
  $("#themeToggle").textContent = theme === "dark" ? "Modo claro" : "Modo escuro";
}

function toggleTheme() {
  const dark = !document.body.classList.contains("dark");
  document.body.classList.toggle("dark", dark);
  localStorage.setItem("conquista-theme", dark ? "dark" : "light");
  $("#themeToggle").textContent = dark ? "Modo claro" : "Modo escuro";
}

bindEvents();
loadSummary();
