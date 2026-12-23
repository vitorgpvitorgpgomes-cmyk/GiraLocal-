// GiraLocal ONLINE - servidor Node sem dependencias.
// Serve o app (app.html) e a API de lojas, pedidos e painel do dono.
// Hospedagem: Render (plano gratis), start: node servidor.js
// Senha do dono: variavel de ambiente SENHA_DONO (troque no Render!)
//   Padrao se nao definir: giralocal123
// Persistencia: o Render gratis apaga dados.json no restart/deploy. Com
// GITHUB_TOKEN + GITHUB_REPO (ex.: vitorgpvitorgpgomes-cmyk/GiraLocal-) o
// servidor guarda uma copia dos dados no proprio repositorio GitHub e
// baixa de volta ao iniciar. Sem essas variaveis, funciona como antes.
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const SENHA_DONO = process.env.SENHA_DONO || "giralocal123";
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "dados.json");
const APP_FILE = path.join(__dirname, "app.html");
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
const GITHUB_REPO = (process.env.GITHUB_REPO || "").trim().replace(/^\/+|\/+$/g, "");
const GITHUB_DADOS = process.env.GITHUB_DADOS_PATH || "dados.json";
const GITHUB_API = (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
const githubAtivo = !!(GITHUB_TOKEN && /^[^/\s]+\/[^/\s]+$/.test(GITHUB_REPO));

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function hojeISO() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function txt(v, max) { return String(v == null ? "" : v).trim().slice(0, max || 300); }

function exemplos() {
  return [
    { id: "ex1", exemplo: true, nome: "Padaria & Café Central", categoria: "Comida", emoji: "🥖",
      endereco: "Centro - José Bonifácio", horario: "Todos os dias, 06h às 20h", whats: "17999990001",
      promo: "Café + pão na chapa por R$ 8 até 10h", taxaEntrega: 4, comissao: 10,
      produtos: [
        { id: "ex1p1", nome: "Café + pão na chapa", preco: 8, emoji: "☕", desc: "Combo da manhã, até às 10h" },
        { id: "ex1p2", nome: "Pão francês (unidade)", preco: 1.2, emoji: "🥖", desc: "Saindo do forno toda hora" },
        { id: "ex1p3", nome: "Coxinha de frango", preco: 7, emoji: "🍗", desc: "Massa crocante, recheio cremoso" },
        { id: "ex1p4", nome: "Fatia de bolo de cenoura", preco: 9.5, emoji: "🍰", desc: "Com cobertura de chocolate" },
        { id: "ex1p5", nome: "Suco de laranja 500ml", preco: 10, emoji: "🥤", desc: "Feito na hora" }
      ] },
    { id: "ex2", exemplo: true, nome: "Borracharia Rápida 24h", categoria: "Serviços", emoji: "🔧",
      endereco: "Av. da Saudade, 450", horario: "Seg a Dom, 07h às 22h", whats: "17999990002",
      promo: "Socorro na cidade em até 20 min", taxaEntrega: 0, comissao: 8,
      produtos: [
        { id: "ex2p1", nome: "Remendo de pneu (carro)", preco: 35, emoji: "🛞", desc: "Conserto e calibragem inclusos" },
        { id: "ex2p2", nome: "Remendo de pneu (moto)", preco: 25, emoji: "🏍️", desc: "Conserto rápido" },
        { id: "ex2p3", nome: "Socorro na cidade", preco: 50, emoji: "🚗", desc: "Vamos até você em José Bonifácio" },
        { id: "ex2p4", nome: "Calibragem completa", preco: 10, emoji: "🔧", desc: "Os 4 pneus + estepe" }
      ] },
    { id: "ex3", exemplo: true, nome: "Moda & Estilo JB", categoria: "Comércio", emoji: "👕",
      endereco: "Rua do Comércio, 310", horario: "Seg a Sáb, 09h às 18h", whats: "17999990003",
      promo: "Nova coleção com 15% off na semana", taxaEntrega: 6, comissao: 12,
      produtos: [
        { id: "ex3p1", nome: "Camiseta básica", preco: 49.9, emoji: "👕", desc: "Várias cores, P ao GG" },
        { id: "ex3p2", nome: "Calça jeans", preco: 119.9, emoji: "👖", desc: "Modelagem slim" },
        { id: "ex3p3", nome: "Vestido florido", preco: 89.9, emoji: "👗", desc: "Coleção nova" },
        { id: "ex3p4", nome: "Boné aba reta", preco: 39.9, emoji: "🧢", desc: "Ajustável" }
      ] }
  ];
}

let db;
function carregar() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.stores)) {
      parsed.sales = Array.isArray(parsed.sales) ? parsed.sales : [];
      return parsed;
    }
  } catch (e) { /* primeiro uso */ }
  const fresh = { stores: exemplos(), sales: [] };
  salvar(fresh);
  return fresh;
}
let iniciado = false; // so sincroniza depois da carga inicial
function salvar(dados) {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(dados || db, null, 2)); }
  catch (e) { console.error("Erro ao salvar dados.json:", e.message); }
  if (iniciado && !dados) agendarSyncGitHub();
}
db = carregar();

// ---- Persistencia no GitHub (repo do dono) ----
// O token so vai no cabecalho da chamada a API; nunca em log nem resposta.
let githubSha = null;          // sha atual do dados.json no repo
let githubConfirmado = false;  // ja sabemos se o arquivo existe ou nao
let githubSincronizado = false;
let alteracoesLocais = 0;
let syncTimer = null, syncRodando = false, syncPendente = false;

function githubRequest(metodo, corpo) {
  return new Promise((resolve, reject) => {
    const url = new URL(GITHUB_API + "/repos/" + GITHUB_REPO + "/contents/" +
      GITHUB_DADOS.split("/").map(encodeURIComponent).join("/"));
    const payload = corpo ? JSON.stringify(corpo) : null;
    const req = (url.protocol === "http:" ? http : https).request(url, {
      method: metodo,
      headers: {
        "Authorization": "Bearer " + GITHUB_TOKEN,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "GiraLocal",
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {})
      },
      timeout: 20000
    }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* resposta vazia */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function baixarDoGitHub() {
  const r = await githubRequest("GET");
  if (r.status === 404) { githubSha = null; githubConfirmado = true; return null; }
  if (r.status !== 200 || !r.json) throw new Error("GitHub respondeu " + r.status);
  githubSha = r.json.sha || null;
  githubConfirmado = true;
  const texto = Buffer.from(String(r.json.content || "").replace(/\s/g, ""), "base64").toString("utf8");
  const parsed = JSON.parse(texto);
  if (!parsed || !Array.isArray(parsed.stores)) throw new Error("dados.json do GitHub invalido");
  parsed.sales = Array.isArray(parsed.sales) ? parsed.sales : [];
  return parsed;
}

async function enviarProGitHub() {
  if (!githubConfirmado) {
    // Nao conseguiu baixar na partida: tenta de novo antes de sobrescrever
    // qualquer coisa no repo (evita apagar lojas reais com os exemplos).
    const remoto = await baixarDoGitHub();
    if (remoto && alteracoesLocais === 0) {
      db = remoto; salvar(db);
      githubSincronizado = true;
      console.log("Dados recuperados do GitHub: " + db.stores.length + " lojas.");
      return;
    }
  }
  const corpo = {
    message: "GiraLocal: atualizar dados (" + db.stores.length + " lojas, " + db.sales.length + " vendas)",
    content: Buffer.from(JSON.stringify(db, null, 2), "utf8").toString("base64")
  };
  if (githubSha) corpo.sha = githubSha;
  let r = await githubRequest("PUT", corpo);
  if ((r.status === 409 || r.status === 422) && r.json) {
    // sha desatualizado (alguem mexeu no repo): pega o sha novo e tenta 1x.
    const atual = await githubRequest("GET");
    if (atual.status === 200 && atual.json) {
      corpo.sha = atual.json.sha;
      r = await githubRequest("PUT", corpo);
    }
  }
  if (r.status !== 200 && r.status !== 201) throw new Error("GitHub respondeu " + r.status);
  githubSha = (r.json && r.json.content && r.json.content.sha) || githubSha;
  githubConfirmado = true;
  githubSincronizado = true;
  console.log("Dados salvos no GitHub (" + db.stores.length + " lojas).");
}

function agendarSyncGitHub() {
  if (!githubAtivo) return;
  alteracoesLocais++;
  githubSincronizado = false;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(rodarSyncGitHub, 3000); // debounce: junta mudancas seguidas
}
async function rodarSyncGitHub() {
  if (syncRodando) { syncPendente = true; return; }
  syncRodando = true;
  try { await enviarProGitHub(); }
  catch (e) {
    console.error("Nao consegui salvar no GitHub (" + e.message + "). Tentando de novo em 60s.");
    clearTimeout(syncTimer);
    syncTimer = setTimeout(rodarSyncGitHub, 60000);
  } finally {
    syncRodando = false;
    if (syncPendente) { syncPendente = false; agendarSyncGitHub(); }
  }
}

async function iniciar() {
  if (githubAtivo) {
    try {
      const remoto = await baixarDoGitHub();
      if (remoto) {
        db = remoto; salvar(db);
        githubSincronizado = true;
        console.log("Dados carregados do GitHub: " + db.stores.length + " lojas, " + db.sales.length + " vendas.");
      } else {
        console.log("Sem dados.json no GitHub ainda; vou subir os dados atuais.");
        agendarSyncGitHub();
      }
    } catch (e) {
      console.error("Nao consegui baixar os dados do GitHub (" + e.message + "); usando os locais por enquanto.");
      clearTimeout(syncTimer);
      syncTimer = setTimeout(rodarSyncGitHub, 30000);
    }
  }
  iniciado = true;
  server.listen(PORT, () => {
    console.log("GiraLocal ONLINE na porta " + PORT + " — lojas: " + db.stores.length);
    console.log(githubAtivo
      ? "Persistencia: GitHub (" + GITHUB_REPO + "/" + GITHUB_DADOS + ") — lojas nao somem no restart."
      : "Persistencia: so local (defina GITHUB_TOKEN e GITHUB_REPO pra nao perder as lojas).");
    if (!process.env.SENHA_DONO) {
      console.log("AVISO: SENHA_DONO nao definida, usando a padrao. Troque no Render!");
    }
  });
}

// Sessoes do dono (em memoria; reiniciar o servidor pede login de novo)
const sessoes = new Map(); // token -> expiraEm
function novoToken() {
  const token = crypto.randomBytes(24).toString("hex");
  sessoes.set(token, Date.now() + 12 * 60 * 60 * 1000);
  return token;
}
function ehDono(req) {
  const auth = req.headers["authorization"] || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const exp = sessoes.get(token);
  if (!exp) return false;
  if (Date.now() > exp) { sessoes.delete(token); return false; }
  return true;
}

function lojaPublica(s) {
  const copia = Object.assign({}, s);
  delete copia.comissao; // comissao e assunto do dono, nao do cliente
  return copia;
}
function lojaPorId(id) { return db.stores.find((s) => s.id === id) || null; }

function limparLoja(body, existente) {
  const base = existente || { id: uid(), exemplo: false, produtos: [] };
  return {
    id: base.id,
    exemplo: !!base.exemplo,
    nome: txt(body.nome, 120) || base.nome || "Sem nome",
    categoria: ["Comida", "Comércio", "Serviços", "Eventos"].includes(body.categoria) ? body.categoria : (base.categoria || "Comércio"),
    emoji: txt(body.emoji, 8) || base.emoji || "🏪",
    endereco: txt(body.endereco, 200),
    horario: txt(body.horario, 120),
    whats: txt(body.whats, 20).replace(/\D/g, ""),
    promo: txt(body.promo, 200),
    taxaEntrega: Math.max(0, num(body.taxaEntrega)),
    comissao: Math.min(100, Math.max(0, num(body.comissao))),
    produtos: Array.isArray(base.produtos) ? base.produtos : []
  };
}
// Foto do produto: base64 (data URL) ja comprimida no celular (~800px, JPEG).
// Limite por foto pra dados.json nao estourar: ~450 mil caracteres (~330 KB).
const MAX_IMAGEM_CHARS = 450000;
function imagemValida(v) {
  return typeof v === "string" && v.length <= MAX_IMAGEM_CHARS &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
}
function limparImagem(body, base) {
  if (!body || !("imagem" in body)) return (base && base.imagem) || ""; // edicao antiga: mantem a foto
  if (!body.imagem) return ""; // remover foto
  return imagemValida(body.imagem) ? body.imagem : ((base && base.imagem) || "");
}
function limparProduto(body, existente) {
  const base = existente || { id: uid() };
  return {
    id: base.id,
    nome: txt(body.nome, 120) || base.nome || "Produto",
    preco: Math.max(0, num(body.preco)),
    emoji: txt(body.emoji, 8) || base.emoji || "🍽️",
    desc: txt(body.desc, 200),
    imagem: limparImagem(body, base)
  };
}
function registrarVenda(store, amount, desc, origin, dateISO) {
  const pct = num(store.comissao);
  const venda = {
    id: uid(), storeId: store.id, storeName: store.nome,
    amount: Math.round(amount * 100) / 100,
    commissionPct: pct,
    commission: Math.round(amount * pct) / 100,
    date: dateISO || hojeISO(), desc: txt(desc, 200), paid: false, origin: origin || "manual"
  };
  db.sales.unshift(venda);
  salvar();
  return venda;
}

function responderJson(res, status, obj) {
  const corpo = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(corpo);
}
function lerBody(req, maxBytes) {
  const limite = maxBytes || 2 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > limite) { reject(new Error("muito grande")); req.destroy(); }
    });
    req.on("end", () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error("json invalido")); }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const rota = url.pathname;
  const metodo = req.method;

  try {
    // App
    if (metodo === "GET" && (rota === "/" || rota === "/index.html" || rota === "/app.html")) {
      try {
        const html = fs.readFileSync(APP_FILE);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
        return res.end(html);
      } catch (e) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("app.html nao encontrado no servidor. Suba o app.html junto do servidor.js.");
      }
    }

    if (metodo === "GET" && rota === "/api/status") {
      return responderJson(res, 200, { app: "GiraLocal", cidade: "José Bonifácio - SP", online: true, lojas: db.stores.length, vendas: db.sales.length,
        persistencia: githubAtivo ? "github" : "local", sincronizado: githubAtivo ? githubSincronizado : false });
    }

    // Catalogo publico (mesmo pra todo mundo)
    if (metodo === "GET" && rota === "/api/lojas") {
      return responderJson(res, 200, { stores: db.stores.map(lojaPublica) });
    }

    // Pedido do cliente: registra a venda/comissao no servidor.
    // O cliente abre o WhatsApp da loja em seguida com a mensagem pronta.
    if (metodo === "POST" && rota === "/api/pedidos") {
      const body = await lerBody(req);
      const store = lojaPorId(body.storeId);
      if (!store) return responderJson(res, 404, { erro: "Loja nao encontrada." });
      const itensPedido = Array.isArray(body.items) ? body.items : [];
      const itens = [];
      let subtotal = 0;
      for (const item of itensPedido) {
        const p = (store.produtos || []).find((x) => x.id === item.productId);
        const qty = Math.max(0, Math.min(99, Math.floor(num(item.qty))));
        if (!p || qty === 0) continue;
        itens.push({ productId: p.id, nome: p.nome, preco: p.preco, qty });
        subtotal += p.preco * qty;
      }
      if (!itens.length) return responderJson(res, 400, { erro: "Pedido vazio." });
      const entrega = body.deliveryMode !== "retirada";
      const taxa = entrega ? num(store.taxaEntrega) : 0;
      const total = Math.round((subtotal + taxa) * 100) / 100;
      const nome = txt(body.nome, 80);
      const venda = registrarVenda(store, total, "Pedido pelo GiraLocal" + (nome ? " — " + nome : ""), "pedido");
      return responderJson(res, 201, {
        ok: true, pedidoId: venda.id, storeId: store.id, storeName: store.nome,
        items: itens, subtotal: Math.round(subtotal * 100) / 100, taxaEntrega: taxa, total
      });
    }

    // Login do dono
    if (metodo === "POST" && rota === "/api/login") {
      const body = await lerBody(req);
      const tentativa = String(body.senha || "");
      const a = Buffer.from(tentativa);
      const b = Buffer.from(SENHA_DONO);
      const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!ok) return responderJson(res, 401, { erro: "Senha errada." });
      return responderJson(res, 200, { ok: true, token: novoToken() });
    }

    // Daqui pra baixo: so o dono
    if (rota.startsWith("/api/dono/")) {
      if (!ehDono(req)) return responderJson(res, 401, { erro: "Faca login no painel do dono." });

      if (metodo === "GET" && rota === "/api/dono/estado") {
        return responderJson(res, 200, { stores: db.stores, sales: db.sales });
      }
      if (metodo === "GET" && rota === "/api/dono/backup") {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="giralocal-backup.json"',
          "Cache-Control": "no-store"
        });
        return res.end(JSON.stringify({ stores: db.stores, sales: db.sales }, null, 2));
      }

      // Importar backup pode trazer muitas fotos: limite maior so nessa rota.
      const body = ["POST", "PUT", "PATCH"].includes(metodo)
        ? await lerBody(req, rota === "/api/dono/importar" ? 25 * 1024 * 1024 : undefined)
        : {};

      if (metodo === "POST" && rota === "/api/dono/lojas") {
        if (!txt(body.nome)) return responderJson(res, 400, { erro: "Coloque o nome da loja." });
        const loja = limparLoja(body, null);
        db.stores.unshift(loja); salvar();
        return responderJson(res, 201, { ok: true, store: loja });
      }

      let m = rota.match(/^\/api\/dono\/lojas\/([^/]+)$/);
      if (m && metodo === "PUT") {
        const atual = lojaPorId(decodeURIComponent(m[1]));
        if (!atual) return responderJson(res, 404, { erro: "Loja nao encontrada." });
        const editada = limparLoja(body, atual);
        db.stores[db.stores.indexOf(atual)] = editada; salvar();
        return responderJson(res, 200, { ok: true, store: editada });
      }
      if (m && metodo === "DELETE") {
        const id = decodeURIComponent(m[1]);
        if (!lojaPorId(id)) return responderJson(res, 404, { erro: "Loja nao encontrada." });
        db.stores = db.stores.filter((s) => s.id !== id); salvar();
        return responderJson(res, 200, { ok: true });
      }

      m = rota.match(/^\/api\/dono\/lojas\/([^/]+)\/produtos$/);
      if (m && metodo === "POST") {
        const store = lojaPorId(decodeURIComponent(m[1]));
        if (!store) return responderJson(res, 404, { erro: "Loja nao encontrada." });
        if (!txt(body.nome)) return responderJson(res, 400, { erro: "Coloque o nome do produto." });
        if (body.imagem && !imagemValida(body.imagem)) return responderJson(res, 400, { erro: "Foto muito grande ou invalida. Escolha outra foto." });
        const produto = limparProduto(body, null);
        store.produtos = store.produtos || [];
        store.produtos.push(produto); salvar();
        return responderJson(res, 201, { ok: true, produto });
      }

      m = rota.match(/^\/api\/dono\/lojas\/([^/]+)\/produtos\/([^/]+)$/);
      if (m && (metodo === "PUT" || metodo === "DELETE")) {
        const store = lojaPorId(decodeURIComponent(m[1]));
        if (!store) return responderJson(res, 404, { erro: "Loja nao encontrada." });
        const pid = decodeURIComponent(m[2]);
        const atual = (store.produtos || []).find((p) => p.id === pid);
        if (!atual) return responderJson(res, 404, { erro: "Produto nao encontrado." });
        if (metodo === "DELETE") {
          store.produtos = store.produtos.filter((p) => p.id !== pid); salvar();
          return responderJson(res, 200, { ok: true });
        }
        if (body.imagem && !imagemValida(body.imagem)) return responderJson(res, 400, { erro: "Foto muito grande ou invalida. Escolha outra foto." });
        const editado = limparProduto(body, atual);
        store.produtos[store.produtos.indexOf(atual)] = editado; salvar();
        return responderJson(res, 200, { ok: true, produto: editado });
      }

      if (metodo === "POST" && rota === "/api/dono/vendas") {
        const store = lojaPorId(body.storeId);
        if (!store) return responderJson(res, 404, { erro: "Loja nao encontrada." });
        const amount = num(body.amount);
        if (amount <= 0) return responderJson(res, 400, { erro: "Coloque o valor da venda." });
        const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : hojeISO();
        const venda = registrarVenda(store, amount, body.desc, "manual", date);
        return responderJson(res, 201, { ok: true, venda });
      }

      if (metodo === "POST" && rota === "/api/dono/vendas/receber-loja") {
        const mes = /^\d{4}-\d{2}$/.test(body.month || "") ? body.month : null;
        let total = 0, qtd = 0;
        for (const v of db.sales) {
          if (v.storeId === body.storeId && !v.paid && (!mes || (v.date || "").slice(0, 7) === mes)) {
            v.paid = true; total += v.commission; qtd++;
          }
        }
        salvar();
        return responderJson(res, 200, { ok: true, recebidas: qtd, total: Math.round(total * 100) / 100 });
      }

      m = rota.match(/^\/api\/dono\/vendas\/([^/]+)$/);
      if (m && metodo === "PATCH") {
        const venda = db.sales.find((v) => v.id === decodeURIComponent(m[1]));
        if (!venda) return responderJson(res, 404, { erro: "Venda nao encontrada." });
        venda.paid = typeof body.paid === "boolean" ? body.paid : !venda.paid;
        salvar();
        return responderJson(res, 200, { ok: true, venda });
      }
      if (m && metodo === "DELETE") {
        const id = decodeURIComponent(m[1]);
        if (!db.sales.find((v) => v.id === id)) return responderJson(res, 404, { erro: "Venda nao encontrada." });
        db.sales = db.sales.filter((v) => v.id !== id); salvar();
        return responderJson(res, 200, { ok: true });
      }

      if (metodo === "POST" && rota === "/api/dono/importar") {
        const dados = body && Array.isArray(body.stores) ? body : null;
        if (!dados) return responderJson(res, 400, { erro: "Backup invalido: faltam as lojas." });
        db = {
          stores: dados.stores.map((s) => {
            const loja = limparLoja(s, { id: txt(s.id, 60) || uid(), exemplo: !!s.exemplo, produtos: [] });
            loja.produtos = (Array.isArray(s.produtos) ? s.produtos : []).map((p) =>
              limparProduto(p, { id: txt(p.id, 60) || uid() }));
            return loja;
          }),
          sales: (Array.isArray(dados.sales) ? dados.sales : []).map((v) => ({
            id: txt(v.id, 60) || uid(), storeId: txt(v.storeId, 60), storeName: txt(v.storeName, 120),
            amount: num(v.amount), commissionPct: num(v.commissionPct), commission: num(v.commission),
            date: /^\d{4}-\d{2}-\d{2}$/.test(v.date || "") ? v.date : hojeISO(),
            desc: txt(v.desc, 200), paid: !!v.paid, origin: txt(v.origin, 30) || "manual"
          }))
        };
        salvar();
        return responderJson(res, 200, { ok: true, lojas: db.stores.length, vendas: db.sales.length });
      }

      if (metodo === "POST" && rota === "/api/dono/restaurar-exemplos") {
        db = { stores: exemplos(), sales: [] };
        salvar();
        return responderJson(res, 200, { ok: true });
      }

      return responderJson(res, 404, { erro: "Rota nao encontrada." });
    }

    return responderJson(res, 404, { erro: "Nao encontrado." });
  } catch (e) {
    console.error(e);
    return responderJson(res, 500, { erro: "Erro no servidor." });
  }
});

iniciar();
