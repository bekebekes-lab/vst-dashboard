// Vercel Serverless Function — proxy para a Google Sheets API
//
// Autentica como Service Account (mesma credencial que o bot.py já usa pra
// ESCREVER na planilha, em GOOGLE_CREDENTIALS) em vez de usar uma API key
// pública. Isso permite que a planilha fique com compartilhamento restrito
// (só a service account precisa ter acesso) em vez de "Qualquer pessoa com
// o link pode visualizar".
//
// Sem dependências externas — usa apenas o módulo "crypto" nativo do Node
// pra assinar o JWT do fluxo OAuth2 de service account do Google.

import { createSign } from 'crypto';
import { requireAuth, getUsuarioDashboard } from './_lib/auth.js';
import { getEscopoTravado, linhaDentroDoEscopo, normalizarNomeEquipe, getCarteiraCodigosPermitidos, carteiraCodigoDoTerritorio } from './_lib/escopo.js';
import { ehAbaBaseCRM, canonicalizarCabecalho } from './_lib/colunas-crm.js';
import { idsCarteira, mapaAbasCarteira, idDaAbaCarteira } from './_lib/gsheets.js';

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// Cache do access token em memória do módulo — sobrevive entre invocações
// enquanto o container da function ficar "quente" (comum na Vercel entre
// requisições próximas), evitando repetir a assinatura JWT + round-trip ao
// Google em toda chamada. O token dura 1h; renova com 60s de margem.
let _cachedToken = null;
let _cachedTokenExpiraEm = 0;

async function getAccessToken() {
  const agora = Math.floor(Date.now() / 1000);
  if (_cachedToken && agora < _cachedTokenExpiraEm - 60) return _cachedToken;

  const raw = process.env.GOOGLE_CREDENTIALS;
  if (!raw) throw new Error('GOOGLE_CREDENTIALS não configurado no servidor');

  const creds = JSON.parse(raw);
  const privateKey = creds.private_key.replace(/\\n/g, '\n');

  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = {
    iss: creds.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: agora,
    exp: agora + 3600,
  };

  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claim))}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKey, 'base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const jwt = `${signingInput}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Falha ao obter access token');

  _cachedToken = data.access_token;
  _cachedTokenExpiraEm = agora + 3600;
  return _cachedToken;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const authUser = await requireAuth(req, res);
  if (!authUser) return;

  // "planilha" seleciona qual spreadsheet consultar — mesma conta de
  // serviço, arquivos diferentes. Omitir o parâmetro mantém o
  // comportamento de sempre (BaseCRM), pra não afetar nenhuma chamada
  // já existente no cliente.
  const PLANILHAS = {
    basecrm: process.env.GOOGLE_SHEETS_ID,
    carteira: idsCarteira()[0],   // pode ter vários arquivos (ver idsCarteira); a aba certa é resolvida mais abaixo
  };
  const { action, sheet, planilha } = req.query;
  const sheetId = PLANILHAS[planilha] || PLANILHAS.basecrm;
  if (!sheetId) return res.status(500).json({ error: `Planilha "${planilha || 'basecrm'}" não configurada no servidor` });

  // Perfil de quem está chamando — usado tanto pro bloqueio de "suporte"
  // abaixo quanto pra trava da Carteira e (mais embaixo) pro filtro de
  // escopo; busca uma vez só e reaproveita nas três checagens.
  const perfilRow = await getUsuarioDashboard(req, authUser.id);
  const perfilUsuario = perfilRow?.perfil || 'consultor';

  // Conta bloqueada (aba Acessos / admin): corta o dado já na hora, mesmo com
  // token ainda válido — o bloqueio no Auth só impede NOVOS tokens.
  if (perfilRow && perfilRow.ativo === false) {
    return res.status(403).json({ error: 'Acesso desativado' });
  }

  // 'suporte' só existe pra dar acesso à Conectividade/EV (dados via RLS
  // própria, nunca por aqui) — não tem NENHUM uso legítimo de dado de
  // planilha. Bloqueia explícito em vez de confiar só na aba escondida na
  // UI: sem isso, getEscopoTravado() devolveria "sem trava" (perfil não
  // reconhecido) e a chamada direta na API vazaria a base inteira.
  if (perfilUsuario === 'suporte') {
    return res.status(403).json({ error: 'Perfil sem acesso a dados de planilha' });
  }

  // Carteira é admin-only na UI (aba só aparece pra perfil='admin' ou
  // 'admin_beta') — trava aqui também, explícito, em vez de confiar no
  // efeito colateral de escopo nulo (que também vale pra perfil sem escopo
  // configurado, não só admin). Exceção: usuários com 'carteira' em
  // acesso_extra_abas (concessão pontual por usuário, sem mudar o perfil
  // nem a trava de escopo dele).
  if (planilha === 'carteira') {
    const temAcessoExtra = (perfilRow?.acesso_extra_abas || []).includes('carteira');
    if (!['admin', 'admin_beta'].includes(perfilUsuario) && !temAcessoExtra) {
      return res.status(403).json({ error: 'Acesso restrito a administradores' });
    }
  }

  // Carteira dividida em mais de um arquivo: a lista junta as abas de todos e cada aba
  // é lida no arquivo onde está (ver mapaAbasCarteira em api/_lib/gsheets.js).
  let sheetIdAlvo = sheetId;
  if (planilha === 'carteira') {
    try {
      if (action === 'list') {
        const titulos = [...(await mapaAbasCarteira(true)).keys()];
        return res.status(200).json({ sheets: titulos.map(title => ({ properties: { title } })) });
      }
      if (action === 'values' && sheet) {
        const id = await idDaAbaCarteira(sheet);
        if (!id) return res.status(404).json({ error: `Aba "${sheet}" não encontrada na Carteira` });
        sheetIdAlvo = id;
      }
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  let url;
  if (action === 'list') {
    url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`;
  } else if (action === 'values') {
    if (!sheet) return res.status(400).json({ error: 'Parâmetro "sheet" é obrigatório para action=values' });
    url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetIdAlvo}/values/${encodeURIComponent(sheet)}`;
  } else {
    return res.status(400).json({ error: 'Parâmetro "action" inválido (use "list" ou "values")' });
  }

  try {
    const accessToken = await getAccessToken();
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await response.json();

    // O NeoSales já renomeou colunas da base (ex.: "PROPRIETÁRIO DO PEDIDO" virou "PROPRIETÁRIO DA
    // ATIVIDADE") e tudo ficou sem consultor. O cabeçalho da BaseCRM é traduzido aqui, num ponto só,
    // para os nomes que o sistema usa (ver api/_lib/colunas-crm.js); se uma coluna obrigatória não
    // for achada, a resposta leva "colunasAusentes" e o Dash avisa em vez de mostrar zeros calado.
    if (action === 'values' && response.ok && planilha !== 'carteira' && ehAbaBaseCRM(sheet)
        && Array.isArray(data.values) && Array.isArray(data.values[0])) {
      const r = canonicalizarCabecalho(data.values[0]);
      if (r.renomeadas.length) data.colunasRenomeadas = r.renomeadas;
      if (r.ausentes.length) {
        data.colunasAusentes = r.ausentes;
        console.error(`BaseCRM "${sheet}": colunas obrigatórias não encontradas: ${r.ausentes.join(', ')}`);
      }
    }

    // Filtra as linhas pelo escopo travado do usuário ANTES de devolver —
    // hoje o navegador recebia a base inteira e filtrava na tela; qualquer
    // um com F12 conseguia ler os dados de todo mundo em ALL_DATA. Admin
    // (escopo null) continua recebendo exatamente o que sempre recebeu,
    // sem passar por nenhuma linha de código nova abaixo.
    if (action === 'values' && response.ok && Array.isArray(data.values) && data.values.length > 0) {
      // Carteira de gestor/supervisão com grupo_ref: trava por unidade (código
      // da tag no fim do "Território"). Substitui o filtro de equipe abaixo,
      // que não se aplica a essa planilha (não tem EQUIPE/PROPRIETÁRIO).
      const carteiraCodigos = planilha === 'carteira'
        ? getCarteiraCodigosPermitidos(perfilUsuario, perfilRow)
        : null;

      if (carteiraCodigos) {
        const header = data.values[0];
        const idxTerritorio = header.findIndex(h =>
          (h || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() === 'territorio');
        if (idxTerritorio === -1 || carteiraCodigos.length === 0) {
          // Sem coluna de território (ou grupo sem unidade liberada): não dá
          // pra filtrar com segurança — só o cabeçalho, nunca a base inteira.
          data.values = [header];
        } else {
          const permitidos = new Set(carteiraCodigos.map(c => c.toUpperCase()));
          data.values = [header, ...data.values.slice(1).filter(row =>
            permitidos.has(carteiraCodigoDoTerritorio(row[idxTerritorio])))];
        }
      }

      const escopo = carteiraCodigos ? null : getEscopoTravado(perfilUsuario, perfilRow);

      // 'StatusBot' (carimbo do robô) não tem dado de venda nem coluna EQUIPE:
      // é só aba/horário, liberado pra qualquer usuário logado.
      if (escopo && sheet !== 'StatusBot') {
        const header = data.values[0];
        const idxEquipe = header.indexOf('EQUIPE');
        const idxProprietario = header.indexOf('PROPRIETÁRIO DO PEDIDO');

        if (idxEquipe === -1 || idxProprietario === -1) {
          // Aba sem essas colunas — não dá pra filtrar com segurança, então
          // devolve só o cabeçalho (nenhuma linha de dado) em vez de vazar
          // tudo sem filtro.
          data.values = [header];
        } else {
          const linhas = data.values.slice(1).filter(row => {
            const equipeNorm = normalizarNomeEquipe(row[idxEquipe]);
            return linhaDentroDoEscopo(equipeNorm, row[idxProprietario], escopo);
          });
          data.values = [header, ...linhas];
        }
      }
    }

    res.status(response.status).json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
