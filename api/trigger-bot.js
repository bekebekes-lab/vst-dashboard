// Vercel Serverless Function — dispara o NeoSales Bot no GitHub Actions
// Token fica seguro em GITHUB_ACTIONS_TOKEN (env var do Vercel)

import { requireAuth } from './_lib/auth.js';

// Trava contra disparos em sequência: cada disparo é um LOGIN novo no NeoSales, e logins demais bloqueiam a conta
// (07/12/2026: ~40 cliques no Atualizar → "Limite temporário de acessos atingido"). Antes de disparar, olha as
// últimas execuções do bot no GitHub:
//   - alguma rodando/na fila → não dispara (já está atualizando)
//   - a última começou há menos de INTERVALO_MIN → não dispara
//   - 2+ falhas seguidas → intervalo sobe para INTERVALO_FALHA_MIN (NeoSales lento ou bloqueado: insistir piora)
const INTERVALO_MIN = 10, INTERVALO_FALHA_MIN = 30;
const RUNS_URL = 'https://api.github.com/repos/bekebekes-lab/vst-dashboard/actions/workflows/bot.yml/runs?per_page=10';
const FALHAS = new Set(['failure', 'startup_failure', 'timed_out']);
const hora = d => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

async function motivoParaEsperar(token) {
  let runs;
  try {
    const r = await fetch(RUNS_URL, { headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (!r.ok) { console.warn('trigger-bot: não consegui ler as execuções', r.status); return null; }   // sem a lista, segue como antes
    runs = (await r.json()).workflow_runs || [];
  } catch (e) { console.warn('trigger-bot: erro ao ler execuções', e.message); return null; }
  if (!runs.length) return null;
  const agora = Date.now();
  // "rodando" só conta se começou há menos de RODANDO_MAX_MIN: o job tem timeout de 15 min, então algo mais velho
  // que isso e ainda "queued"/"in_progress" é execução fantasma do GitHub (ex.: 07/12 16:21 e 16:28) — não trava.
  const RODANDO_MAX_MIN = 30;
  const rodando = runs.find(x => x.status !== 'completed' && agora - Date.parse(x.created_at) < RODANDO_MAX_MIN * 60000);
  if (rodando) {
    const min = Math.max(0, Math.round((agora - Date.parse(rodando.created_at)) / 60000));
    return `O robô já está atualizando a base (começou há ${min} min). Aguarde ele terminar — os dados recarregam sozinhos.`;
  }
  runs = runs.filter(x => x.status === 'completed');
  if (!runs.length) return null;
  let falhas = 0;
  for (const x of runs) { if (FALHAS.has(x.conclusion)) falhas++; else break; }
  const intervalo = falhas >= 2 ? INTERVALO_FALHA_MIN : INTERVALO_MIN;
  const ultima = Date.parse(runs[0].created_at), libera = new Date(ultima + intervalo * 60000);
  if (agora >= libera.getTime()) return null;
  if (falhas >= 2) return `O robô falhou nas últimas ${falhas} tentativas (o NeoSales pode estar lento ou ter bloqueado o login por excesso de acessos). Para não bloquear a conta, a próxima tentativa fica liberada às ${hora(libera)}.`;
  return `A base foi atualizada há ${Math.round((agora - ultima) / 60000)} min. Nova atualização liberada às ${hora(libera)} (intervalo de ${INTERVALO_MIN} min para não bloquear o login do NeoSales).`;
}

export default async function handler(req, res) {
  // Só aceita POST
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!(await requireAuth(req, res))) return;

  const token = process.env.GITHUB_ACTIONS_TOKEN;
  if (!token) {
    return res.status(500).json({ error: 'Token não configurado' });
  }

  // Repassa o período selecionado no Dash pro bot — "BaseCRM" (Atual/Live)
  // vira input vazio (mês corrente, comportamento de sempre); uma aba
  // histórica "BaseCRM MMYYYY" vira o input "MMYYYY", que o bot.py usa pra
  // extrair o mês inteiro e gravar na aba correspondente, sem tocar na live.
  const periodoSelecionado = (req.body?.periodo || 'BaseCRM').toString().trim();
  const matchHistorico = periodoSelecionado.match(/^BaseCRM\s+(\d{2})(\d{4})$/);
  const periodoInput = matchHistorico ? `${matchHistorico[1]}${matchHistorico[2]}` : '';

  const espera = await motivoParaEsperar(token);
  if (espera) return res.status(429).json({ error: espera, aguardar: true });

  try {
    const response = await fetch(
      'https://api.github.com/repos/bekebekes-lab/vst-dashboard/actions/workflows/bot.yml/dispatches',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main', inputs: { periodo: periodoInput } }),
      }
    );

    // GitHub retorna 204 No Content em caso de sucesso
    if (response.status === 204) {
      return res.status(200).json({ ok: true, message: 'Bot disparado com sucesso' });
    }

    const errorBody = await response.text();
    return res.status(response.status).json({ error: errorBody });

  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
