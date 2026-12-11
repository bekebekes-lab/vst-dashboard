// Visão "Carteira" do Beta2 = a aba Carteira do Dash atual (planilha separada, ~40 mil clientes):
// totais, quadros de Voz e Banda Larga (aptos a renovar, classificação, TM, faixa de linhas), busca de
// clientes, detalhe do cliente e extração em CSV. Reproduz renderCarteiraOverview/carteiraBlocoProduto/
// renderCarteiraBusca/carteiraExportarCsv do index.html (~14060-15230).
//
// Também o "Comparativo (churn entre carteiras)" (index.html renderCarteiraComparativo ~14833): compara
// por CNPJ a base selecionada com uma ou mais bases ANTERIORES e lista quem saiu da carteira, cancelou
// tudo (continua na planilha, sem linha ativa) ou cancelou parte das linhas. A trava do servidor
// (api/sheets.js: a Carteira só vai para admin/admin_beta ou quem tem acesso extra, e por unidade para
// gestor/supervisão) continua valendo; a exportação CSV segue bloqueada para gestor e supervisão.

import * as C from './carteira-dados.js';
import { esc, icone, fmtInt, criarMultiSelect, prefs } from './ui.js';
import { abrirDetalheRegistro } from './detalhe.js';

const CORES_CLASSE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948', '#94a3b8'];
const LIMITE = 200;

// Aba 'baseneo' (mesma leitura de beta/churn.js carregarBaseNeo): CNPJ (só dígitos) -> [{ consultor, equipe, etapa, ts }].
async function carregarBaseNeoCarteira() {
  const dados = await C.baixarBase('baseneo');
  const mapa = new Map();
  dados.forEach(l => {
    const cnpj = (l['CPF-CNPJ'] || '').replace(/\D/g, '');
    const consultor = C.valor(l['USUARIO']), equipe = C.valor(l['EQUIPE']);
    if (!cnpj || (!consultor && !equipe)) return;
    const m = (l['ÚLTIMA'] || l['ULTIMA'] || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    const ts = m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0;
    if (!mapa.has(cnpj)) mapa.set(cnpj, []);
    mapa.get(cnpj).push({ consultor, equipe, etapa: (l['ETAPA'] || '').trim().toUpperCase(), ts });
  });
  return mapa;
}
const pct = (v, t) => (t ? Math.round((v / t) * 100) : 0);

// ── Comparativo (churn entre carteiras) ─────────────────────────────────────
const ROT_TIPO = { saiu_da_carteira: 'Saiu da carteira', sem_linha_ativa: 'Cancelou (sem linha ativa)', reduziu_linhas: 'Cancelou parcialmente' };
const COR_TIPO = { saiu_da_carteira: 'var(--erro-600)', sem_linha_ativa: '#c47f00', reduziu_linhas: '#2a78d6' };
// num: ordena do maior para o menor no 1º clique; texto começa A-Z
const COLS_COMP = [
  { k: 'cnpj', r: 'CNPJ', v: x => x.linha['CNPJ'] || '' },
  { k: 'razao', r: 'Razão Social', v: x => x.linha['Razão Social'] || '' },
  { k: 'unidade', r: 'Unidade', v: x => C.unidade(x.linha) },
  { k: 'cidadeuf', r: 'Cidade/UF', v: x => `${x.linha['DSC_MUNICIPIO'] || ''}/${x.linha['UF'] || ''}` },
  { k: 'vozAntes', r: 'Voz antes', num: true, v: x => x.vozAntes },
  { k: 'vozAgora', r: 'Voz agora', num: true, v: x => x.vozAgora },
  { k: 'blAntes', r: 'BL antes', num: true, v: x => x.blAntes },
  { k: 'blAgora', r: 'BL agora', num: true, v: x => x.blAgora },
  { k: 'classe', r: 'Classe', v: x => x.linha['Classificação'] || '' },
  { k: 'situacao', r: 'Situação', v: x => ROT_TIPO[x.tipo] || '' },
  { k: 'pico', r: 'Pico de linhas em', num: true, v: x => x.baseOrdem },
];
const ehAnterior = (b, a) => (b.ano !== a.ano ? b.ano < a.ano : b.mes !== a.mes ? b.mes < a.mes : b.versao < a.versao);
const digitosCnpj = r => (r['CNPJ'] || '').replace(/\D/g, '');
// O mapa de cabeçalhos de carteira-dados.js é global e montado pela 1ª linha que passar por campo():
// ao ler outra base, zera antes e depois, para a visão geral (base atual) nunca herdar o mapa errado.
const comMapaDaBase = fn => { C.resetCampos(); try { return fn(); } finally { C.resetCampos(); } };

// ctx() => { perfil }
export function criarCarteira(host, ctx) {
  const st = { dados: [], base: null, bases: [], visao12: false, iniciou: false, req: 0, f: { revenda: '', uf: '', associada: '', tmVoz: [], tmBL: [], cnae: [] }, busca: '', resultados: [], visaoRes: 'clientes', baseneo: null, baseneoStatus: null,
    comp: { ativo: false, sel: new Set(), req: 0, ult: null, col: null, asc: true } };

  host.innerHTML = `
    <section class="painel prod-ctl-painel"><div class="prod-ctl">
      <label class="chip chip-sel"><span>Base (mês)</span><select id="c-base" aria-label="Base"></select></label>
      <label class="busca"><input type="search" id="c-busca" placeholder="CNPJ, razão social ou vários CNPJs colados" title="Cole vários CNPJs de uma vez (com ou sem pontos) para ver todos esses clientes" autocomplete="off" aria-label="Buscar CNPJ ou razão social"></label>
      <label class="chip chip-sel"><span>Tag da Unidade</span><select id="c-revenda" aria-label="Tag da unidade"></select></label>
      <label class="chip chip-sel"><span>UF</span><select id="c-uf" aria-label="UF"></select></label>
      <label class="chip chip-sel"><span>Carteira associada</span><select id="c-assoc" aria-label="Carteira associada"></select></label>
      <div id="c-tmvoz"></div><div id="c-tmbl"></div><div id="c-cnae"></div>
      <label class="chip chip-chk" title="Piloto: considera apto a renovar a partir de 12 meses de contrato, para qualquer classificação"><input type="checkbox" id="c-12m"><span>Visão piloto (12 meses)</span></label>
      <label class="chip chip-chk" title="Compara a base selecionada com uma ou mais bases anteriores e lista os clientes que saíram"><input type="checkbox" id="c-comp-ativo"><span>Comparativo (churn entre carteiras)</span></label>
      <button type="button" class="btn btn-fantasma" id="c-csv" title="Baixa em CSV todos os clientes que batem com os filtros e a busca">Extrair CSV</button>
    </div></section>
    <div id="c-status"></div><div id="c-comp"></div><div class="est-topo"><div class="est-stats" id="c-stats"></div></div>
    <div id="c-graficos"></div><div id="c-tabela"></div>`;
  const $ = s => host.querySelector(s);
  const msTmVoz = criarMultiSelect({ rotulo: 'TM Voz', onChange: v => { st.f.tmVoz = v; aoFiltrar(); } });
  const msTmBl = criarMultiSelect({ rotulo: 'TM BL', onChange: v => { st.f.tmBL = v; aoFiltrar(); } });
  const msCnae = criarMultiSelect({ rotulo: 'CNAE', onChange: v => { st.f.cnae = v; aoFiltrar(); } });
  $('#c-tmvoz').replaceWith(msTmVoz.el); $('#c-tmbl').replaceWith(msTmBl.el); $('#c-cnae').replaceWith(msCnae.el);
  const bloqueiaCsv = () => ['gestor', 'supervisao'].includes(ctx().perfil);
  $('#c-csv').hidden = bloqueiaCsv();

  // ── filtros ────────────────────────────────────────────────────────────────
  const passaFiltros = (r, f, ign) => {
    if (ign !== 'revenda' && f.revenda && C.unidade(r) !== f.revenda) return false;
    if (ign !== 'uf' && f.uf && C.ufDe(r) !== f.uf) return false;
    if (ign !== 'associada' && f.associada && C.associada(r) !== f.associada) return false;
    if (ign !== 'tmVoz' && f.tmVoz.length && !f.tmVoz.includes(C.linhas(r) > 0 ? String(C.tm(r)) : C.TM_VAZIO)) return false;
    if (ign !== 'tmBL' && f.tmBL.length && !f.tmBL.includes(C.linhasBL(r) > 0 ? String(C.tmBL(r)) : C.TM_VAZIO)) return false;
    if (ign !== 'cnae' && f.cnae.length && !f.cnae.includes(C.cnaeChave(r))) return false;
    return true;
  };
  const algumFiltro = f => !!(f.revenda || f.uf || f.associada || f.tmVoz.length || f.tmBL.length || f.cnae.length);
  // Vários CNPJs colados de uma vez (com ou sem pontos, por linha/espaço/vírgula): com 2+ documentos a busca vira
  // "qualquer um destes"; 12–13 dígitos (zeros perdidos no Excel) são completados até 14. Igual a carteiraPassaBusca do index.html.
  const cnpjsDaBusca = termo => { const d = (termo || '').split(/[\s,;|]+/).map(t => t.replace(/\D/g, '')).filter(x => x.length >= 11 && x.length <= 14).map(x => (x.length >= 12 ? x.padStart(14, '0') : x)); return d.length >= 2 ? new Set(d) : null; };
  let cacheBusca = { termo: null, set: null };
  const passaBusca = (r, termo, dig) => {
    if (!termo) return true;
    if (cacheBusca.termo !== termo) cacheBusca = { termo, set: cnpjsDaBusca(termo) };
    if (cacheBusca.set) { const d = (r['CNPJ'] || '').replace(/\D/g, ''); return cacheBusca.set.has(d.length >= 12 ? d.padStart(14, '0') : d); }
    return (r['Razão Social'] || '').toLowerCase().includes(termo) || !!(dig && (r['CNPJ'] || '').replace(/\D/g, '').includes(dig));
  };

  // opções de cada filtro restringidas pelos OUTROS (cascata nos dois sentidos)
  function atualizarOpcoes() {
    const f = st.f, ord = (a, b) => (a === C.TM_VAZIO) - (b === C.TM_VAZIO) || a.localeCompare(b, 'pt-BR', { numeric: true });
    const de = (ign, fn) => { const s = new Set(); for (const r of st.dados) if (passaFiltros(r, f, ign)) { const v = fn(r); if (v) s.add(v); } return [...s]; };
    const cnaeOrd = (a, b) => (a === C.CNAE_VAZIO) - (b === C.CNAE_VAZIO) || a.localeCompare(b, 'pt-BR');
    const fill = (id, itens, atual, todos) => { const sel = $(id); const l = [...itens].sort((a, b) => a.localeCompare(b, 'pt-BR')); if (atual && !l.includes(atual)) l.push(atual); sel.innerHTML = `<option value="">${todos}</option>` + l.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join(''); sel.value = atual; };
    fill('#c-revenda', de('revenda', r => { const u = C.unidade(r); return u !== '—' ? u : null; }), f.revenda, 'Todas as tags');
    fill('#c-uf', de('uf', C.ufDe), f.uf, 'Todas');
    fill('#c-assoc', de('associada', C.associada), f.associada, 'Todas');
    msTmVoz.atualizar(de('tmVoz', r => (C.linhas(r) > 0 ? String(C.tm(r)) : C.TM_VAZIO)).sort(ord), f.tmVoz);
    msTmBl.atualizar(de('tmBL', r => (C.linhasBL(r) > 0 ? String(C.tmBL(r)) : C.TM_VAZIO)).sort(ord), f.tmBL);
    const cn = de('cnae', C.cnaeChave).sort(cnaeOrd);
    msCnae.atualizar(cn, f.cnae);
    msCnae.el.querySelector('.ms-btn').title = cn.length ? '' : 'O robô ainda não preencheu o CNAE desta base na planilha';
  }
  const aoFiltrar = () => { atualizarOpcoes(); desenhar(); };

  // ── carga de base ──────────────────────────────────────────────────────────
  async function carregar(titulo) {
    const eu = ++st.req;
    $('#c-status').innerHTML = '<div class="vazio"><span class="spinner"></span> Carregando carteira (base grande, pode levar um pouco)…</div>';
    $('#c-stats').innerHTML = ''; $('#c-graficos').innerHTML = ''; $('#c-tabela').innerHTML = '';
    try {
      if (!st.bases.length) {
        st.bases = await C.listarBases();
        $('#c-base').innerHTML = st.bases.map(b => `<option value="${esc(b.titulo)}">${esc(C.rotuloBase(b, st.bases))}</option>`).join('');
      }
      const chave = titulo || st.base || (C.escolherBasePadrao(st.bases) || {}).titulo;
      if (!chave) throw new Error('Nenhuma base de carteira encontrada na planilha.');
      const dados = await C.baixarBase(chave);
      if (eu !== st.req) return;
      st.dados = dados; st.base = chave; $('#c-base').value = chave;
      st.f = { revenda: '', uf: '', associada: '', tmVoz: [], tmBL: [], cnae: [] };
      $('#c-status').innerHTML = '';
      atualizarOpcoes(); desenhar();
      if (st.comp.ativo) desenharComparativo();   // base atual mudou: chips (só anteriores) e resultado
    } catch (e) {
      if (eu !== st.req) return;
      $('#c-status').innerHTML = `<div class="alerta alerta-erro"><b>Erro ao carregar carteira</b> ${esc(e.message)}</div>`;
    }
  }

  // ── desenho ────────────────────────────────────────────────────────────────
  const rosca = itens => {
    const total = itens.reduce((s, i) => s + i.value, 0) || 1; let acc = 0;
    const stops = itens.map(i => { const de = (acc / total * 100).toFixed(2); acc += i.value; return `${i.color} ${de}% ${(acc / total * 100).toFixed(2)}%`; }).join(', ');
    return { total, stops };
  };
  const pizza = (titulo, itens) => {
    const { total, stops } = rosca(itens);
    return `<div class="c-card"><h4>${esc(titulo)}</h4><div class="c-pizza"><div class="c-disco" style="background:conic-gradient(${stops || 'var(--cinza-200) 0 100%'})"></div>
      <div class="c-leg">${itens.map(i => `<div><span class="ponto" style="background:${i.color}"></span><span class="c-leg-n">${esc(i.label)}</span><b>${fmtInt(i.value)} <small>(${pct(i.value, total)}%)</small></b></div>`).join('')}</div></div></div>`;
  };
  const barras = (titulo, itens) => {
    const total = itens.reduce((s, i) => s + i.value, 0) || 1, max = Math.max(...itens.map(i => i.value), 1);
    return `<div class="c-card"><h4>${esc(titulo)}</h4>${itens.map(i => `<div class="c-barra"><span class="c-rot">${esc(i.label)}</span><div class="hb-trilho"><div class="hb-barra" style="width:${Math.max(Math.round(i.value / max * 100), i.value > 0 ? 2 : 0)}%"></div></div><b>${fmtInt(i.value)} <small>(${pct(i.value, total)}%)</small></b></div>`).join('')}</div>`;
  };
  function blocoProduto(titulo, fnLinhas, fnTM, dados) {
    const apto = r => C.aptoBase(fnTM(r), r['Classificação'], st.visao12);
    let lA = 0, lN = 0, cA = 0, cN = 0; const clL = {}, clC = {}, ftL = {}, ftC = {}, flL = {}, flC = {};
    C.FAIXAS_TM.forEach(f => { ftL[f.label] = 0; ftC[f.label] = 0; }); C.FAIXAS_LINHAS.forEach(f => { flL[f.label] = 0; flC[f.label] = 0; });
    for (const r of dados) {
      const l = fnLinhas(r); if (l <= 0) continue;
      if (apto(r)) { lA += l; cA++; } else { lN += l; cN++; }
      const cls = (r['Classificação'] || '').trim().toUpperCase() || 'Sem classificação'; clL[cls] = (clL[cls] || 0) + l; clC[cls] = (clC[cls] || 0) + 1;
      const ft = C.faixaDe(fnTM(r), C.FAIXAS_TM); if (ft) { ftL[ft] += l; ftC[ft]++; }
      const fl = C.faixaDe(l, C.FAIXAS_LINHAS); if (fl) { flL[fl] += l; flC[fl]++; }
    }
    const cls = Object.keys(clL).sort(), cor = c => CORES_CLASSE[cls.indexOf(c) % CORES_CLASSE.length];
    return `<h3 class="c-titulo">${esc(titulo)}</h3>
      <h5>Aptas a Renovar</h5><div class="c-grade">${pizza('Linhas', [{ label: 'Aptas', value: lA, color: '#16a34a' }, { label: 'Não aptas', value: lN, color: '#dc2626' }])}${pizza('CNPJs', [{ label: 'Aptos', value: cA, color: '#16a34a' }, { label: 'Não aptos', value: cN, color: '#dc2626' }])}</div>
      <h5>Por Classificação (TM)</h5><div class="c-grade">${pizza('Linhas', cls.map(c => ({ label: c, value: clL[c], color: cor(c) })))}${pizza('Clientes', cls.map(c => ({ label: c, value: clC[c], color: cor(c) })))}</div>
      <h5>Por Tempo de Contrato (TM)</h5><div class="c-grade c-grade-l">${barras('CNPJs', C.FAIXAS_TM.map(f => ({ label: f.label, value: ftC[f.label] })))}${barras('Linhas', C.FAIXAS_TM.map(f => ({ label: f.label, value: ftL[f.label] })))}</div>
      <h5>Por Faixa de Linhas</h5><div class="c-grade c-grade-l">${barras('CNPJs', C.FAIXAS_LINHAS.map(f => ({ label: f.label, value: flC[f.label] })))}${barras('Linhas', C.FAIXAS_LINHAS.map(f => ({ label: f.label, value: flL[f.label] })))}</div>`;
  }

  function desenhar() {
    if (!st.dados.length) return;
    const f = st.f, dados = st.dados.filter(r => passaFiltros(r, f));
    const tClientes = dados.filter(C.temAtividade).length, tVoz = dados.reduce((s, r) => s + C.linhas(r), 0), tBL = dados.reduce((s, r) => s + C.linhasBL(r), 0), tLinhas = tVoz + tBL;
    const gClientes = st.dados.filter(C.temAtividade).length, gVoz = st.dados.reduce((s, r) => s + C.linhas(r), 0), gBL = st.dados.reduce((s, r) => s + C.linhasBL(r), 0);
    // % sempre sobre a base inteira (sem filtro): quanto esse recorte representa do total da empresa
    $('#c-stats').innerHTML = [[tLinhas, 'linhas no total', pct(tLinhas, gVoz + gBL)], [tClientes, 'clientes', pct(tClientes, gClientes)], [tVoz, 'linhas (voz)', pct(tVoz, gVoz)], [tBL, 'linhas (banda larga)', pct(tBL, gBL)]]
      .map(([v, t, p]) => `<span class="stat"><b>${fmtInt(v)}</b> ${t} <span class="prod-dica">(${p}%)</span></span>`).join('');
    $('#c-graficos').innerHTML = blocoProduto('Voz', C.linhas, C.tm, dados) + blocoProduto('Banda Larga', C.linhasBL, C.tmBL, dados);
    desenharBusca();
  }

  function desenharBusca() {
    const termo = ($('#c-busca').value || '').trim().toLowerCase(), f = st.f;
    if (!termo && !algumFiltro(f)) { $('#c-tabela').innerHTML = ''; return; }
    const dig = termo.replace(/\D/g, ''), todos = st.dados.filter(r => passaFiltros(r, f) && passaBusca(r, termo, dig)), res = todos.slice(0, LIMITE);
    st.resultados = res;
    if (!res.length) { $('#c-tabela').innerHTML = '<section class="painel"><div class="vazio">Nenhum cliente encontrado.</div></section>'; return; }
    const sn = v => (v ? '<span class="txt-pos">Sim</span>' : '<span class="prod-dica">Não</span>');
    const cab = `<header class="painel-cab"><div class="painel-tit"><h2>Resultados</h2><p>${fmtInt(todos.length)} cliente(s)${todos.length > LIMITE ? (bloqueiaCsv() ? ` · mostrando os ${LIMITE} primeiros — refine a busca/filtros` : ` · mostrando os ${LIMITE} primeiros — use "Extrair CSV" para a lista completa`) : ''}</p></div>
      <div class="seg" role="group" aria-label="Visão dos resultados">${[['clientes', 'Clientes'], ['analise', 'Análise']].map(([v, rot]) => `<button type="button" class="seg-btn${st.visaoRes === v ? ' ativo' : ''}" data-cvisao="${v}" aria-pressed="${st.visaoRes === v}">${rot}</button>`).join('')}</div></header>`;
    if (st.visaoRes === 'analise') { $('#c-tabela').innerHTML = `<section class="painel">${cab}<div class="painel-corpo">${tabelaAnalise(res)}</div></section>`; return; }
    $('#c-tabela').innerHTML = `<section class="painel">${cab}
      <div class="painel-corpo"><div class="tab-wrap"><table class="tab"><thead><tr><th>CNPJ</th><th>Razão Social</th><th>Unidade</th><th>Cidade/UF</th><th>CNAE</th><th class="num">Linhas Voz</th><th class="num">TM Voz</th><th>Apto Voz</th><th class="num">Linhas BL</th><th class="num">TM BL</th><th>Apto BL</th><th>Classe</th></tr></thead>
      <tbody>${res.map((r, i) => `<tr><td style="font-family:monospace;font-size:12px">${esc(r['CNPJ'] || '—')}</td><td><button type="button" class="lnk" data-det="${i}">${esc(r['Razão Social'] || '—')}</button></td><td>${esc(C.unidade(r))}</td><td>${esc(r['DSC_MUNICIPIO'] || '—')}/${esc(r['UF'] || '—')}</td>
        <td style="white-space:nowrap" title="${esc(C.cnaeDescricao(r))}">${esc(C.cnaeFormatado(C.cnaeCodigo(r)) || '—')}</td><td class="num">${C.linhas(r)}</td><td class="num">${C.tm(r)}</td><td>${sn(C.linhas(r) > 0 && C.aptoBase(C.tm(r), r['Classificação'], st.visao12))}</td>
        <td class="num">${C.linhasBL(r)}</td><td class="num">${C.tmBL(r)}</td><td>${sn(C.linhasBL(r) > 0 && C.aptoBase(C.tmBL(r), r['Classificação'], st.visao12))}</td><td>${esc(r['Classificação'] || '—')}</td></tr>`).join('')}</tbody></table></div></div></section>`;
  }

  // ── Resultados › Análise (igual a carteiraTabelaAnalise do index.html) ──────────
  // Último consultor / equipe / data vêm da aba 'baseneo' (pedido mais recente do CNPJ, qualquer etapa); sem
  // histórico lá, caem nas colunas da base do mês (NEO VST / ULTIMA NEGOCIAÇÃO; Associado(s) / Equipe em dez/2026).
  function ultimoAtendimento(r) {
    const cnpj = (r['CNPJ'] || '').replace(/\D/g, '');
    const hist = (cnpj && st.baseneo?.get(cnpj)) || [];
    const ult = hist.reduce((a, h) => (!a || h.ts >= a.ts) ? h : a, null);
    const parceiro = C.associada(r) || C.valor(r['Associado(s)']);
    const eqMes = C.valor(r['Equipe']);
    const equipeBase = C.valor(r['NEO VST (EQUIPE)']) || (/^sem equipe/i.test(eqMes) ? '' : eqMes);
    if (ult) return { consultor: ult.consultor, equipe: ult.equipe || equipeBase, parceiro, data: ult.ts ? new Date(ult.ts).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '', etapa: ult.etapa };
    return { consultor: C.valor(r['NEO VST (CONSULTOR)']), equipe: equipeBase, parceiro, data: C.valor(r['ULTIMA NEGOCIAÇÃO']) || C.valor(r['ULTIMA NEGOCIACAO']), etapa: '' };
  }
  function tabelaAnalise(res) {
    const aviso = st.baseneoStatus === 'carregando' ? '<div class="prod-dica" style="margin-bottom:var(--e2)"><span class="spinner"></span> Carregando o histórico de negociações (aba baseneo)…</div>'
      : st.baseneoStatus === 'erro' ? '<div class="txt-neg" style="margin-bottom:var(--e2)">Não consegui ler o histórico de negociações (aba baseneo) — mostrando só o que está na base do mês.</div>' : '';
    return `${aviso}<div class="tab-wrap"><table class="tab"><thead><tr><th>CNPJ</th><th>Razão Social</th><th class="num">Linhas Voz</th><th class="num">TM Voz (meses)</th><th>Último consultor</th><th>Equipe / carteira parceiro</th><th>Última negociação</th></tr></thead><tbody>${res.map((r, i) => {
      const u = ultimoAtendimento(r);
      const eq = u.equipe ? esc(u.equipe) + (u.parceiro ? ` <span class="prod-dica">· parceiro ${esc(u.parceiro)}</span>` : '') : (u.parceiro ? `Parceiro: ${esc(u.parceiro)}` : '—');
      return `<tr><td style="font-family:monospace;font-size:12px;white-space:nowrap">${esc(r['CNPJ'] || '—')}</td><td><button type="button" class="lnk" data-det="${i}">${esc(r['Razão Social'] || '—')}</button></td><td class="num">${C.linhas(r)}</td><td class="num">${C.linhas(r) > 0 ? C.tm(r) : '—'}</td>
        <td>${esc(u.consultor || '—')}${u.etapa ? ` <span class="prod-dica">· ${esc(u.etapa.toLowerCase())}</span>` : ''}</td><td>${eq}</td><td style="white-space:nowrap">${esc(u.data || '—')}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  function trocarVisaoResultado(v) {
    st.visaoRes = v;
    if (v === 'analise' && !st.baseneo && st.baseneoStatus !== 'carregando') {
      st.baseneoStatus = 'carregando';
      carregarBaseNeoCarteira().then(m => { st.baseneo = m; st.baseneoStatus = 'ok'; }).catch(e => { console.error('baseneo:', e); st.baseneoStatus = 'erro'; })
        .finally(() => { if (st.visaoRes === 'analise') desenharBusca(); });
    }
    desenharBusca();
  }

  // ── Comparativo (churn entre carteiras) ──────────────────────────────────────
  // Só Tag/UF/Carteira associada entram no recorte (como no Dash): TM e CNAE mudam de um mês para o
  // outro e fariam cliente que continua na carteira parecer que "saiu".
  const noRecorte = r => (!st.f.revenda || C.unidade(r) === st.f.revenda) && (!st.f.uf || C.ufDe(r) === st.f.uf) && (!st.f.associada || C.associada(r) === st.f.associada);
  const rotulo = b => C.rotuloBase(b, st.bases);
  const ordemBase = b => b.ano * 10000 + b.mes * 100 + b.versao;

  // chips só com bases ANTERIORES à atual ("quem saiu" vai da mais antiga para a atual); v1 e v2 do
  // mesmo mês podem ser marcadas juntas — a consolidação fica com o maior nº de linhas de cada CNPJ
  function desenharComparativo() {
    const box = $('#c-comp');
    if (!st.comp.ativo) { box.innerHTML = ''; st.comp.ult = null; return; }
    const atual = st.bases.find(b => b.titulo === st.base);
    const outras = atual ? st.bases.filter(b => ehAnterior(b, atual)) : [];
    const disponiveis = new Set(outras.map(b => b.titulo));
    [...st.comp.sel].forEach(t => { if (!disponiveis.has(t)) st.comp.sel.delete(t); });
    const chips = outras.length
      ? outras.map(b => { const on = st.comp.sel.has(b.titulo); return `<button type="button" class="chip-mes${on ? ' ativo' : ''}" data-cbase="${esc(b.titulo)}" aria-pressed="${on}">${esc(rotulo(b))}</button>`; }).join('')
        + '<button type="button" class="btn btn-fantasma" data-cbase-todas>Selecionar todas</button><button type="button" class="btn btn-fantasma" data-cbase-limpar>Limpar</button>'
      : '<span class="prod-dica">Não há base anterior à selecionada para comparar.</span>';
    box.innerHTML = `<section class="painel"><header class="painel-cab"><div class="painel-tit"><h2>Comparativo (churn entre carteiras)</h2>
      <p>Clientes das bases marcadas que saíram, cancelaram ou reduziram linhas na base atual (${esc(atual ? rotulo(atual) : st.base || '')})</p></div></header>
      <div class="painel-corpo"><div class="prod-meses-chips"><span class="prod-dica">Comparar base atual com</span>${chips}</div><div id="c-comp-res"></div></div></section>`;
    calcularComparativo();
  }

  async function calcularComparativo() {
    const res = $('#c-comp-res'); if (!res) return;
    const eu = ++st.comp.req;
    if (!st.comp.sel.size) { res.innerHTML = ''; st.comp.ult = null; return; }
    res.innerHTML = '<div class="vazio"><span class="spinner"></span> Calculando comparativo…</div>';
    const atuais = comMapaDaBase(() => {
      const ativos = new Map(), todos = new Map();
      for (const r of st.dados) {
        if (!noRecorte(r)) continue;
        const d = digitosCnpj(r); if (!d) continue;
        if (!todos.has(d)) todos.set(d, r);
        if (!ativos.has(d) && C.temAtividade(r)) ativos.set(d, { voz: C.linhas(r), bl: C.linhasBL(r) });
      }
      return { ativos, todos };
    });
    const marcadas = st.bases.filter(b => st.comp.sel.has(b.titulo)).sort((a, b) => ordemBase(a) - ordemBase(b));
    // união das bases marcadas, sem repetir CNPJ: vale o MAIOR total de linhas (Voz+BL) visto entre elas
    const consolidado = new Map(), erros = [];
    for (const b of marcadas) {
      let dadosBase;
      try { dadosBase = await C.baixarBase(b.titulo); } catch (e) { erros.push(`${rotulo(b)}: ${e.message}`); continue; }
      if (eu !== st.comp.req) return;
      comMapaDaBase(() => {
        const vistos = new Set();
        for (const r of dadosBase) {
          if (!noRecorte(r) || !C.temAtividade(r)) continue;
          const d = digitosCnpj(r); if (!d || vistos.has(d)) continue;
          vistos.add(d);
          const voz = C.linhas(r), bl = C.linhasBL(r), ex = consolidado.get(d);
          if (!ex || voz + bl > ex.vozAntes + ex.blAntes) consolidado.set(d, { linha: r, vozAntes: voz, blAntes: bl, baseLabel: rotulo(b), baseOrdem: ordemBase(b) });
        }
      });
    }
    if (eu !== st.comp.req) return;
    // perdas: sumiu da planilha / continua sem linha ativa / continua ativo com menos linhas
    const perdas = [];
    consolidado.forEach((x, d) => {
      const agora = atuais.ativos.get(d);
      if (!agora) perdas.push({ ...x, tipo: atuais.todos.has(d) ? 'sem_linha_ativa' : 'saiu_da_carteira', vozAgora: 0, blAgora: 0 });
      else if (agora.voz + agora.bl < x.vozAntes + x.blAntes) perdas.push({ ...x, tipo: 'reduziu_linhas', vozAgora: agora.voz, blAgora: agora.bl });
    });
    st.comp.ult = { perdas, total: consolidado.size, erros, titulo: `${marcadas.map(rotulo).join(' + ')} → base atual` };
    st.comp.col = null; st.comp.asc = true;
    desenharResultadoComparativo();
  }

  const ordenarPerdas = lista => {
    const col = COLS_COMP.find(c => c.k === st.comp.col); if (!col) return lista;
    return [...lista].sort((a, b) => { const va = col.v(a), vb = col.v(b); const cmp = col.num ? va - vb : String(va).localeCompare(String(vb), 'pt-BR'); return st.comp.asc ? cmp : -cmp; });
  };

  function desenharResultadoComparativo() {
    const res = $('#c-comp-res'), u = st.comp.ult; if (!res || !u) return;
    const avisos = u.erros.map(e => `<div class="alerta alerta-erro">${esc(e)}</div>`).join('');
    const tit = `<p class="prod-dica"><b>${esc(u.titulo)}</b></p>`;
    if (!u.total) { res.innerHTML = avisos + tit + '<div class="vazio">Nenhum cliente encontrado nas bases selecionadas.</div>'; return; }
    if (!u.perdas.length) { res.innerHTML = avisos + tit + `<div class="vazio txt-pos">Nenhuma perda — os ${fmtInt(u.total)} clientes dessas bases continuam ativos e com o mesmo nível de linhas (ou mais) na base atual.</div>`; return; }
    const de = t => u.perdas.filter(x => x.tipo === t);
    const soma = l => ({ voz: l.reduce((s, x) => s + x.vozAntes - x.vozAgora, 0), bl: l.reduce((s, x) => s + x.blAntes - x.blAgora, 0) });
    const saiu = de('saiu_da_carteira'), cancelou = de('sem_linha_ativa'), reduziu = de('reduziu_linhas'), tot = soma(u.perdas);
    const stat = (cor, html) => `<span class="stat" style="color:${cor}">${html}</span>`;
    const vb = s => `<b>${fmtInt(s.voz)}</b> voz / <b>${fmtInt(s.bl)}</b> BL`;
    const th = c => `<th class="${c.num ? 'num' : ''}"><button type="button" class="th-ord${st.comp.col === c.k ? ' ativo' : ''}" data-cord="${c.k}">${esc(c.r)}<span class="seta">${st.comp.col === c.k ? (st.comp.asc ? '↑' : '↓') : '↕'}</span></button></th>`;
    res.innerHTML = avisos + `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">${tit}${bloqueiaCsv() ? '' : '<button type="button" class="btn btn-fantasma" data-comp-csv>Baixar relatório (CSV)</button>'}</div>
      <h5>CNPJs</h5><div class="est-stats">${stat('var(--erro-600)', `<b>${fmtInt(u.perdas.length)}</b> de ${fmtInt(u.total)} clientes tiveram perda (${pct(u.perdas.length, u.total)}%)`)}${stat(COR_TIPO.saiu_da_carteira, `<b>${fmtInt(saiu.length)}</b> saíram da carteira`)}${stat(COR_TIPO.sem_linha_ativa, `<b>${fmtInt(cancelou.length)}</b> cancelaram (sem linha ativa)`)}${stat(COR_TIPO.reduziu_linhas, `<b>${fmtInt(reduziu.length)}</b> cancelaram parcialmente`)}</div>
      <h5>Linhas</h5><div class="est-stats">${stat('var(--erro-600)', `${vb(tot)} perdidas no total`)}${stat(COR_TIPO.saiu_da_carteira, `${vb(soma(saiu))} (saiu da carteira)`)}${stat(COR_TIPO.sem_linha_ativa, `${vb(soma(cancelou))} (cancelou)`)}${stat(COR_TIPO.reduziu_linhas, `${vb(soma(reduziu))} (cancelou parcialmente)`)}</div>
      <div class="tab-wrap" style="max-height:420px;margin-top:8px"><table class="tab"><thead><tr>${COLS_COMP.map(th).join('')}</tr></thead>
      <tbody>${ordenarPerdas(u.perdas).map(x => `<tr><td style="font-family:monospace;font-size:12px;white-space:nowrap">${esc(x.linha['CNPJ'] || '—')}</td><td>${esc(x.linha['Razão Social'] || '—')}</td><td>${esc(C.unidade(x.linha))}</td>
        <td>${esc(x.linha['DSC_MUNICIPIO'] || '—')}/${esc(x.linha['UF'] || '—')}</td><td class="num">${x.vozAntes}</td><td class="num">${x.vozAgora}</td><td class="num">${x.blAntes}</td><td class="num">${x.blAgora}</td>
        <td>${esc(x.linha['Classificação'] || '—')}</td><td style="white-space:nowrap;color:${COR_TIPO[x.tipo]}">${ROT_TIPO[x.tipo]}</td><td style="white-space:nowrap">${esc(x.baseLabel)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function exportarComparativoCsv() {
    if (bloqueiaCsv()) { alert('Seu acesso à Carteira não inclui extração em CSV.'); return; }
    const u = st.comp.ult; if (!u || !u.perdas.length) return;
    const cab = ['CNPJ', 'Razão Social', 'Unidade', 'Cidade', 'UF', 'Voz Antes', 'Voz Agora', 'BL Antes', 'BL Agora', 'Classificação', 'Situação', 'Pico de linhas em'];
    const linhasCsv = ordenarPerdas(u.perdas).map(x => [x.linha['CNPJ'] || '', x.linha['Razão Social'] || '', C.unidade(x.linha), x.linha['DSC_MUNICIPIO'] || '', x.linha['UF'] || '',
      x.vozAntes, x.vozAgora, x.blAntes, x.blAgora, x.linha['Classificação'] || '', ROT_TIPO[x.tipo], x.baseLabel]);
    const e = v => '"' + String(v).replace(/"/g, '""') + '"';
    const csv = '﻿' + [cab, ...linhasCsv].map(l => l.map(e).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `comparativo_carteira_${(st.base || 'base').replace(/[^\w-]+/g, '_')}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(a.href);
  }

  function detalhe(i) {
    const r = st.resultados[i]; if (!r) return;
    const DEST = ['Telefone de Contato', 'Nome do ADM'], ruim = v => !v || v === '#N/A' || v === '#N/D' || v === '#NOME?';
    const destacados = DEST.filter(k => r[k] !== undefined).map(k => [k, ruim(r[k]) ? '—' : r[k]]);
    const campos = [...destacados, ...Object.entries(r).filter(([k, v]) => !DEST.includes(k) && !C.CAMPOS_IGNORADOS.has(k) && v !== '' && !ruim(v))];
    abrirDetalheRegistro(r, { titulo: r['Razão Social'] || 'Cliente da Carteira', campos });
  }

  function exportarCsv() {
    if (bloqueiaCsv()) { alert('Seu acesso à Carteira não inclui extração em CSV.'); return; }
    const f = st.f, termo = ($('#c-busca').value || '').trim().toLowerCase(), dig = termo.replace(/\D/g, '');
    const ls = st.dados.filter(r => passaFiltros(r, f) && passaBusca(r, termo, dig));
    if (!ls.length) { alert('Nenhum cliente para os filtros atuais.'); return; }
    const cab = ['CNPJ', 'Razão Social', 'Unidade', 'Carteira Associada', 'Cidade', 'UF', 'Classificação', 'Linhas Voz', 'TM Voz (meses)', 'Faixa TM Voz', 'Apto Voz', 'Linhas BL', 'TM BL (meses)', 'Faixa TM BL', 'Apto BL', 'Telefone de Contato', 'Nome do ADM', 'CNAE', 'Descrição CNAE', 'Último consultor', 'Equipe', 'Carteira parceiro', 'Última negociação'];
    const sn = v => (v ? 'Sim' : 'Não'), ap = (t, r) => C.aptoBase(t, r['Classificação'], st.visao12);
    const dados = ls.map(r => [r['CNPJ'] || '', r['Razão Social'] || '', C.unidade(r), C.associada(r) || '', r['DSC_MUNICIPIO'] || '', r['UF'] || '', r['Classificação'] || '',
      C.linhas(r), C.tm(r), C.linhas(r) > 0 ? (C.faixaDe(C.tm(r), C.FAIXAS_TM) || '') : '', sn(C.linhas(r) > 0 && ap(C.tm(r), r)),
      C.linhasBL(r), C.tmBL(r), C.linhasBL(r) > 0 ? (C.faixaDe(C.tmBL(r), C.FAIXAS_TM) || '') : '', sn(C.linhasBL(r) > 0 && ap(C.tmBL(r), r)),
      C.valor(r['Telefone de Contato']), C.valor(r['Nome do ADM']), C.cnaeFormatado(C.cnaeCodigo(r)), C.cnaeDescricao(r),
      ...(u => [u.consultor || '', u.equipe || '', u.parceiro || '', u.data || ''])(ultimoAtendimento(r))]);
    const e = v => '"' + String(v).replace(/"/g, '""') + '"';
    const csv = '﻿' + [cab, ...dados].map(l => l.map(e).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const t = new Date().toISOString().slice(0, 16).replace(/[-T:]/g, '').replace(/(\d{8})(\d{4})/, '$1_$2');
    a.download = `carteira_${(st.base || 'base').replace(/\s+/g, '_')}_${t}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(a.href);
  }

  $('#c-base').addEventListener('change', e => { if (e.target.value && e.target.value !== st.base) carregar(e.target.value); });
  // Tag/UF/Carteira associada também recortam o comparativo
  const aoRecortar = () => { aoFiltrar(); if (st.comp.ativo) calcularComparativo(); };
  $('#c-revenda').addEventListener('change', e => { st.f.revenda = e.target.value; aoRecortar(); });
  $('#c-uf').addEventListener('change', e => { st.f.uf = e.target.value; aoRecortar(); });
  $('#c-assoc').addEventListener('change', e => { st.f.associada = e.target.value; aoRecortar(); });
  $('#c-comp-ativo').addEventListener('change', e => { st.comp.ativo = e.target.checked; if (!st.comp.ativo) { st.comp.sel.clear(); st.comp.req++; } desenharComparativo(); });
  $('#c-12m').addEventListener('change', e => { st.visao12 = e.target.checked; desenhar(); });
  let t; $('#c-busca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(desenharBusca, 250); });
  // campo de uma linha descarta as quebras ao colar uma coluna do Excel (os CNPJs grudariam): troca por espaço
  $('#c-busca').addEventListener('paste', e => {
    const tx = e.clipboardData?.getData('text') || '';
    if (!/[\r\n\t]/.test(tx)) return;
    e.preventDefault();
    const el = e.target;
    el.setRangeText(tx.replace(/[\r\n\t]+/g, ' ').trim(), el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  $('#c-csv').addEventListener('click', exportarCsv);
  host.addEventListener('click', e => {
    const d = e.target.closest('[data-det]'); if (d) return detalhe(Number(d.dataset.det));
    const vr = e.target.closest('[data-cvisao]'); if (vr) return trocarVisaoResultado(vr.dataset.cvisao);
    const b = e.target.closest('[data-cbase]');
    if (b) { const t = b.dataset.cbase, on = !st.comp.sel.has(t); on ? st.comp.sel.add(t) : st.comp.sel.delete(t); b.classList.toggle('ativo', on); b.setAttribute('aria-pressed', on); return calcularComparativo(); }
    if (e.target.closest('[data-cbase-todas]')) { host.querySelectorAll('[data-cbase]').forEach(x => { st.comp.sel.add(x.dataset.cbase); x.classList.add('ativo'); x.setAttribute('aria-pressed', true); }); return calcularComparativo(); }
    if (e.target.closest('[data-cbase-limpar]')) { st.comp.sel.clear(); host.querySelectorAll('[data-cbase]').forEach(x => { x.classList.remove('ativo'); x.setAttribute('aria-pressed', false); }); return calcularComparativo(); }
    const o = e.target.closest('[data-cord]');
    if (o) { const k = o.dataset.cord, col = COLS_COMP.find(c => c.k === k); if (st.comp.col === k) st.comp.asc = !st.comp.asc; else { st.comp.col = k; st.comp.asc = !col.num; } return desenharResultadoComparativo(); }
    if (e.target.closest('[data-comp-csv]')) exportarComparativoCsv();
  });

  return { mostrar() { if (!st.iniciou) { st.iniciou = true; carregar(); } } };
}
