-- Discadora: remove o índice só de data, redundante com o índice único (data_registro, usuario_nome, telefonia, duracao),
-- que começa pela mesma coluna e atende todas as consultas por período (api/discadora-historico.js e discadora-voip.js).
-- Motivo: espaço do banco (495,46 MB em 08/12/2026, perto do limite de 500 MB). Liberou ~42 MB (→ 452,88 MB).
-- Efeito medido: consulta de 1 mês (50 mil linhas) foi de 1,14 s para 1,35 s.
-- JÁ APLICADA no Supabase em 08/12/2026. Para desfazer: CREATE INDEX CONCURRENTLY idx_discadora_ligacoes_data ON public.discadora_ligacoes (data_registro);
DROP INDEX CONCURRENTLY IF EXISTS public.idx_discadora_ligacoes_data;
