// Visão "Metas" do Beta2 = a aba Metas do Dash atual (index.html initMetas/renderMetas). Só admin master (perfil
// 'admin'); o banco também trava: config_simulador2, de onde vêm as metas, só é lida pelo perfil 'admin' (RLS).
// Painel evolutivo dia a dia rumo às faixas de duas metas da política Claro, com as metas do Simulador 2.0:
//  01 Fator adicional (item 2.3): meta trimestral de Móvel Voz e Fixa BL; Faixa 1/2/3 = 100/120/140%.
//  02 Meta de HC / Bônus Produtividade (item 2.7): meta ponderada pela rampa; Faixa 1/2/3 = 60/80/100%
//     (trava: ≥4 HCs e ≥60% em Voz e BL; Solução Digital abaixo de 100% derruba 1 faixa).
// Dia da venda = DATA REF; dias úteis = seg a sex, sem feriados. Ao mudar a regra no Dash atual, atualizar aqui.

import { getGrupoKey, parseDataBR } from './nucleo.js';
import { esc, fmtInt, fmtMoeda } from './ui.js';
import { FILAS_POR_VISAO, FATORES_FIXOS_TABELA1, FATORES_ADICIONAIS_TABELA1, gfMontarCfg } from './politica.js';
import { RAMPA_PRODUTIVIDADE, FAIXAS_BONUS_PRODUTIVIDADE, S2_DEFAULTS } from './politica-sim.js';

const FAIXAS_FATOR = [{ l: 'Faixa 1', p: 100, cor: '#D97706' }, { l: 'Faixa 2', p: 120, cor: '#2563EB' }, { l: 'Faixa 3', p: 140, cor: '#16A34A' }];
const FAIXAS_HC = [{ l: 'Faixa 1', p: 60, cor: '#D97706' }, { l: 'Faixa 2', p: 80, cor: '#2563EB' }, { l: 'Faixa 3', p: 100, cor: '#16A34A' }];
const VISOES = [['ativo', 'Somente ativo'], ['ativacao', '+ Ativação'], ['aprovados', '+ Aprovados'], ['geral', 'Geral']];
const pctTxt = v => v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
const br2 = n => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (v, dinheiro) => (dinheiro ? fmtMoeda(v) : fmtInt(v));

export const podeVerMetas = perfil => perfil === 'admin';

// realizado por dia (Voz = VOZ Novo + Portabilidade; BL = VIRTUA; SD = receita de Serv. Digitais), como s2PuxarDados
function serieDiaria(rows, ano, mes, visao, monitorDup) {
  const dias = new Date(ano, mes, 0).getDate(), filas = FILAS_POR_VISAO[visao] || FILAS_POR_VISAO.ativo;
  const nova = () => ({ inicio: 0, dia: new Array(dias).fill(0), foraDoMes: 0 });
  const s = { voz: nova(), bl: nova(), sd: nova() };
  (rows || []).forEach(r => {
    if (!filas.includes(r['FILA'] || '')) return;
    const g = r['GRUPO'] || '', d = parseDataBR(r['DATA REF']);
    const noMes = d && d.getFullYear() === ano && d.getMonth() + 1 === mes;
    const somar = (alvo, val) => { if (noMes) alvo.dia[d.getDate() - 1] += val; else { alvo.inicio += val; alvo.foraDoMes++; } };
    if (getGrupoKey(g, r['PRODUTO'] || '', '', monitorDup) === 'SERV. DIGITAIS') somar(s.sd, Math.round((parseFloat((r['VALOR UNIT'] || '0').toString().replace(',', '.')) || 0) * 100) / 100);
    if (g === 'VOZ - Novo' || g === 'VOZ - Portabilidade') somar(s.voz, parseInt(r['QUANTIDADE']) || 1);
    else if (g === 'NET PJ - VIRTUA') somar(s.bl, parseInt(r['QUANTIDADE']) || 1);
  });
  Object.values(s).forEach(x => { let a = x.inicio; x.acum = x.dia.map(q => (a += q)); x.total = a; });
  return { dias, ...s };
}

function calendario(ano, mes, dias) {
  const hoje = new Date(), atual = hoje.getFullYear() === ano && hoje.getMonth() + 1 === mes, futuro = new Date(ano, mes - 1, 1) > hoje;
  const diaHoje = atual ? hoje.getDate() : (futuro ? 0 : dias + 1);
  let total = 0, decorridos = 0, restantes = 0;
  for (let d = 1; d <= dias; d++) { const w = new Date(ano, mes - 1, d).getDay(); if (w === 0 || w === 6) continue; total++; if (d < diaHoje) decorridos++; else restantes++; }
  return { total, decorridos, restantes, ultimoDia: atual ? hoje.getDate() : (futuro ? 0 : dias) };
}

function barra(pct, faixas, max) {
  const pos = p => Math.min(p / max * 100, 100);
  return `<div class="mt-barra"><div class="mt-barra-fill" style="width:${pos(pct)}%"></div>${faixas.map(f => `<div class="mt-marco" style="left:${pos(f.p)}%;border-color:${f.cor}"><span style="color:${f.cor}">${f.p}%</span></div>`).join('')}</div>`;
}

function grafico(serie, dias, cal, linhas, proj, dinheiro) {
  const W = 600, H = 210, pl = 48, pr = 76, pt = 12, pb = 24, iw = W - pl - pr, ih = H - pt - pb, ate = cal.ultimoDia;
  const maxY = Math.max(1, ...linhas.map(l => l.v), ate ? serie.acum[ate - 1] : 0, proj || 0) * 1.08;
  const x = d => pl + (d - 1) / Math.max(dias - 1, 1) * iw, y = v => pt + ih - v / maxY * ih;
  const pts = serie.acum.slice(0, ate).map((v, i) => `${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const eixo = v => (dinheiro ? 'R$ ' + (v >= 1000 ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : Math.round(v)) : fmtInt(v));
  const tx = [1, 5, 10, 15, 20, 25, dias].filter((d, i, a) => d <= dias && a.indexOf(d) === i);
  return `<div class="mt-graf"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Realizado acumulado por dia">
    ${[0, .25, .5, .75, 1].map(f => maxY / 1.08 * f).map(v => `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--borda)"/><text x="${pl - 6}" y="${y(v) + 3}" font-size="10" text-anchor="end" fill="var(--texto-3)">${eixo(v)}</text>`).join('')}
    ${tx.map(d => `<text x="${x(d)}" y="${H - 6}" font-size="10" text-anchor="middle" fill="var(--texto-3)">${d}</text>`).join('')}
    ${linhas.map(l => `<line x1="${pl}" x2="${W - pr}" y1="${y(l.v)}" y2="${y(l.v)}" stroke="${l.cor}" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${W - pr + 4}" y="${y(l.v) + 3}" font-size="10" font-weight="700" fill="${l.cor}">${esc(l.l)}</text>`).join('')}
    ${ate && proj != null && ate < dias ? `<line x1="${x(ate)}" y1="${y(serie.acum[ate - 1])}" x2="${x(dias)}" y2="${y(proj)}" stroke="var(--marca-600)" stroke-width="1.5" stroke-dasharray="2 4" opacity=".7"/>` : ''}
    ${pts ? `<polyline points="${pts}" fill="none" stroke="var(--marca-600)" stroke-width="2.5" stroke-linejoin="round"/><circle cx="${x(ate)}" cy="${y(serie.acum[ate - 1])}" r="3.5" fill="var(--marca-600)"/>` : ''}
  </svg></div>`;
}

function cartao({ titulo, serie, meta, faixas, max, cal, dias, dinheiro, ganho, nota }) {
  const real = serie.total, pct = meta > 0 ? real / meta * 100 : 0;
  const proj = cal.decorridos > 0 ? real / cal.decorridos * cal.total : null, pctProj = proj != null && meta > 0 ? proj / meta * 100 : null;
  const idxDe = p => faixas.reduce((a, f, i) => (p >= f.p ? i : a), -1);
  const fa = idxDe(pct) >= 0 ? faixas[idxDe(pct)] : null, fp = pctProj == null ? -1 : idxDe(pctProj);
  const alvoDe = f => (dinheiro ? meta * f.p / 100 : Math.ceil(meta * f.p / 100));
  const linhas = faixas.map((f, i) => {
    const alvo = alvoDe(f), falta = Math.max(0, alvo - real);
    const porDia = falta > 0 && cal.restantes > 0 ? (dinheiro ? falta / cal.restantes : Math.ceil(falta / cal.restantes)) : null;
    return `<tr><td><b style="color:${f.cor}">${f.l}</b> · ${f.p}%</td><td class="num">${fmt(alvo, dinheiro)}</td>
      <td class="num">${falta > 0 ? fmt(falta, dinheiro) : '<span class="txt-pos"><b>atingida ✓</b></span>'}</td>
      <td class="num">${falta <= 0 ? '—' : porDia != null ? fmt(porDia, dinheiro) + '/dia' : '<span class="txt-neg">mês encerrado</span>'}</td>${ganho ? `<td class="num">${ganho(i)}</td>` : ''}</tr>`;
  }).join('');
  if (!(meta > 0)) return `<section class="painel mt-card"><div class="mt-card-tit">${esc(titulo)}</div><div class="mt-card-num">${fmt(real, dinheiro)} <small>/ sem meta</small></div><p class="prod-dica">Informe a meta no Simulador 2.0 desta competência para ver as faixas.</p></section>`;
  return `<section class="painel mt-card">
    <div class="mt-card-cab"><div><div class="mt-card-tit">${esc(titulo)}</div><div class="mt-card-num">${fmt(real, dinheiro)} <small>/ ${fmt(meta, dinheiro)}</small></div></div>
      <span class="mt-badge" style="background:${fa ? fa.cor : '#94A3B8'}1f;color:${fa ? fa.cor : 'var(--texto-3)'}">${pctTxt(pct)} · ${fa ? fa.l : 'abaixo da Faixa 1'}</span></div>
    ${barra(pct, faixas, max)}
    <p class="mt-proj">${proj == null ? 'Sem dia útil decorrido ainda para projetar.' : `No ritmo atual (${cal.decorridos} de ${cal.total} dias úteis): <b>${fmt(proj, dinheiro)}</b> no fim do mês · <b>${pctTxt(pctProj)}</b> · ${fp >= 0 ? `<b style="color:${faixas[fp].cor}">${faixas[fp].l}</b>` : 'abaixo da Faixa 1'}`}</p>
    <div class="tab-wrap"><table class="tab"><thead><tr><th><span class="mt-th">Faixa</span></th><th class="num"><span class="mt-th">Precisa</span></th><th class="num"><span class="mt-th">Falta</span></th><th class="num"><span class="mt-th">Por dia útil</span></th>${ganho ? '<th class="num"><span class="mt-th">Ganho</span></th>' : ''}</tr></thead><tbody>${linhas}</tbody></table></div>
    ${grafico(serie, dias, cal, faixas.map(f => ({ v: alvoDe(f), l: `${f.l} · ${f.p}%`, cor: f.cor })), proj, dinheiro)}
    ${nota ? `<p class="prod-dica">${nota}</p>` : ''}</section>`;
}

// ctx() => { perfil, periodoS2(), rows(), monitorDup(), carregarConfig(periodo) }
export function criarMetas(host, ctx) {
  const st = { visao: 'ativo', cfg: null, periodo: null, req: 0, erro: null };

  async function carregarCfg() {
    const periodo = ctx().periodoS2();
    if (st.periodo === periodo && st.cfg) return;
    const eu = ++st.req;
    let data = [], erro = null;
    try { data = await ctx().carregarConfig(periodo); } catch (e) { erro = e.message; }
    if (eu !== st.req) return;
    const v = k => data.find(d => d.chave === k)?.valor, num = (k, def) => { const x = v(k); return x == null || x === '' ? def : (parseFloat(x) || 0); };
    st.cfg = { ...gfMontarCfg(periodo, data), metaHc: { voz: num('meta-voz', S2_DEFAULTS['meta-voz']), bl: num('meta-bl', S2_DEFAULTS['meta-bl']), sd: num('meta-sd', S2_DEFAULTS['meta-sd']) }, rampa: RAMPA_PRODUTIVIDADE.map((r, i) => num('rampa-disp-' + i, 0)) };
    st.erro = erro; st.periodo = periodo;
  }

  function desenhar() {
    if (!podeVerMetas(ctx().perfil)) { host.innerHTML = '<div class="alerta alerta-erro">Acesso restrito aos administradores master.</div>'; return; }
    const cfg = st.cfg; if (!cfg) return;
    const rows = ctx().rows();
    if (!rows || !rows.length) { host.innerHTML = '<div class="vazio"><span class="spinner"></span> Aguardando os dados da BaseCRM…</div>'; return; }
    const [ano, mes] = cfg.periodo.split('-').map(Number), serie = serieDiaria(rows, ano, mes, st.visao, ctx().monitorDup()), cal = calendario(ano, mes, serie.dias);
    const cluster = FATORES_FIXOS_TABELA1[cfg.cluster] ? cfg.cluster : 'P';
    const hcs = cfg.rampa.reduce((a, b) => a + b, 0), pond = u => RAMPA_PRODUTIVIDADE.reduce((t, r, i) => t + cfg.rampa[i] * Math.ceil(r.pct * u), 0);
    const mVoz = pond(cfg.metaHc.voz), mBl = pond(cfg.metaHc.bl), mSd = pond(cfg.metaHc.sd);
    const pVoz = mVoz > 0 ? serie.voz.total / mVoz * 100 : 0, pBl = mBl > 0 ? serie.bl.total / mBl * 100 : 0, pSd = mSd > 0 ? serie.sd.total / mSd * 100 : 0;
    const trava = hcs >= 4 && pVoz >= 60 && pBl >= 60, menor = Math.min(pVoz, pBl);
    const fBase = trava ? (FAIXAS_BONUS_PRODUTIVIDADE.find(f => menor >= f.min && menor <= f.max) || FAIXAS_BONUS_PRODUTIVIDADE[0]) : FAIXAS_BONUS_PRODUTIVIDADE[0];
    let iF = FAIXAS_BONUS_PRODUTIVIDADE.indexOf(fBase); if (trava && pSd < 100 && iF > 0) iF--;
    const fFinal = FAIXAS_BONUS_PRODUTIVIDADE[iF], bonus = trava ? fFinal.valor * hcs : 0;
    const ganhoHc = i => fmtMoeda(FAIXAS_BONUS_PRODUTIVIDADE[i + 1].valor * hcs);
    const fora = serie.voz.foraDoMes + serie.bl.foraDoMes + serie.sd.foraDoMes;
    const comum = { cal, dias: serie.dias };
    host.innerHTML = `
      ${st.erro ? `<div class="alerta alerta-erro"><b>Não foi possível ler as metas do Simulador 2.0</b> ${esc(st.erro)}</div>` : ''}
      ${!st.erro && !cfg.salva ? `<div class="alerta">A competência ${esc(cfg.periodo)} não tem configuração salva no Simulador 2.0 — usando os valores padrão (cluster ${cluster}, metas trimestrais ${fmtInt(cfg.metaMovelVoz)}/${fmtInt(cfg.metaFixaBl)}, HCs zerados).</div>` : ''}
      <section class="painel prod-ctl-painel"><div class="prod-ctl">
        <div class="seg" role="group" aria-label="Escopo">${VISOES.map(([k, r]) => `<button type="button" class="seg-btn${k === st.visao ? ' ativo' : ''}" data-mvisao="${k}" aria-pressed="${k === st.visao}"><span>${r}</span></button>`).join('')}</div>
        <span class="stat">Competência <b>${String(mes).padStart(2, '0')}/${ano}</b></span><span class="stat">Cluster <b>${cluster}</b></span>
        <span class="stat">Dias úteis <b>${cal.decorridos}</b> de ${cal.total} · <b>${cal.restantes}</b> restantes</span>
      </div></section>
      <h3 class="c-titulo">01 · Fator adicional — meta trimestral</h3>
      <p class="prod-dica">Item 2.3: a partir de 100% da meta trimestral o fator de comissão ganha um adicional por faixa (Faixa 1 = 100%, Faixa 2 = 120%, Faixa 3 = 140%), conforme o cluster.</p>
      <div class="mt-grade">
        ${cartao({ ...comum, titulo: 'Móvel Voz (VOZ Novo + Portabilidade)', serie: serie.voz, meta: cfg.metaMovelVoz, faixas: FAIXAS_FATOR, max: 150, ganho: i => `Novo +${br2(FATORES_ADICIONAIS_TABELA1.vozNovo[i][cluster])} · Port. +${br2(FATORES_ADICIONAIS_TABELA1.vozPort[i][cluster])}` })}
        ${cartao({ ...comum, titulo: 'Fixa Básica Banda Larga (VIRTUA)', serie: serie.bl, meta: cfg.metaFixaBl, faixas: FAIXAS_FATOR, max: 150, ganho: i => `+${br2(FATORES_ADICIONAIS_TABELA1.virtua[i][cluster])}` })}
      </div>
      <h3 class="c-titulo">02 · Meta de HC — Bônus Produtividade</h3>
      <p class="prod-dica">Item 2.7: meta = soma da meta de cada HC pelo estágio da rampa (Simulador 2.0). Faixa 1 = 60% (R$ 1.200), Faixa 2 = 80% (R$ 1.700), Faixa 3 = 100% (R$ 2.300) por vendedor, pela menor entre Voz e BL; precisa de 4+ HCs e 60% nas duas; Solução Digital abaixo de 100% derruba 1 faixa.</p>
      <div class="est-stats mt-kpis">
        <span class="stat">HCs na rampa <b>${fmtInt(hcs)}</b></span>
        <span class="stat">Trava <b class="${trava ? 'txt-pos' : 'txt-neg'}">${hcs < 4 ? 'Inelegível (&lt;4 HCs)' : trava ? 'OK' : 'Abaixo de 60%'}</b></span>
        <span class="stat">Faixa <b>${fBase.label} → ${fFinal.label}</b> (após SD)</span>
        <span class="stat">Bônus hoje <b class="txt-pos">${fmtMoeda(bonus)}</b></span>
      </div>
      <div class="mt-grade">
        ${cartao({ ...comum, titulo: 'Móvel Voz — meta de HC', serie: serie.voz, meta: mVoz, faixas: FAIXAS_HC, max: 110, ganho: ganhoHc })}
        ${cartao({ ...comum, titulo: 'Fixa Básica BL — meta de HC', serie: serie.bl, meta: mBl, faixas: FAIXAS_HC, max: 110, ganho: ganhoHc })}
        ${cartao({ ...comum, titulo: 'Solução Digital — meta de HC (receita)', serie: serie.sd, meta: mSd, faixas: [{ l: 'Meta', p: 100, cor: '#16A34A' }], max: 110, dinheiro: true, nota: 'Não define faixa: abaixo de 100% a faixa do bônus cai uma posição (item 2.7-iii-6).' })}
      </div>
      <p class="prod-dica">"Ganho" no Bônus = total da faixa com os ${fmtInt(hcs)} HCs de hoje. Dia da venda = DATA REF; dias úteis de segunda a sexta, sem feriados.${fora ? ` ${fmtInt(fora)} registro(s) sem DATA REF do mês entram no ponto de partida do gráfico (contam no total).` : ''}</p>`;
  }

  host.addEventListener('click', e => { const b = e.target.closest('[data-mvisao]'); if (b && b.dataset.mvisao !== st.visao) { st.visao = b.dataset.mvisao; desenhar(); } });

  return {
    async mostrar() {
      if (!podeVerMetas(ctx().perfil)) return desenhar();
      if (!st.cfg) host.innerHTML = '<div class="vazio"><span class="spinner"></span> Carregando metas…</div>';
      await carregarCfg(); desenhar();
    },
  };
}
