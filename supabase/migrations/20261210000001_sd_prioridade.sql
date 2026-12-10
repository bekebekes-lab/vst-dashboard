-- Qualidade > SD (Blip GO): coluna Prioridade (Sim / Não) por pedido.
--
-- Grão: pedido. "Sem marcação" não é gravado: é a AUSÊNCIA de linha. Marcar a linha da tela grava o mesmo
-- valor em todos os pedidos dela (igual às faturas pagas em sd_pagamentos).
--
-- Segurança: RLS ligada e NENHUMA policy -> anon e authenticated não leem nem escrevem. Só o servidor
-- (api/qualidade.js, chave de serviço) acessa, e ele exige perfil 'admin' ou a concessão 'qualidade'.

create table if not exists public.sd_prioridade (
  pedido       text        primary key,
  prioridade   text        not null check (prioridade in ('sim', 'nao')),
  marcado_por  text        not null,
  marcado_em   timestamptz not null default now()
);

alter table public.sd_prioridade enable row level security;
