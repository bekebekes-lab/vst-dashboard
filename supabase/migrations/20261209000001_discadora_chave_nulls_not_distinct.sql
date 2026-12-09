-- Discadora: a chave única (data_registro, usuario_nome, telefonia, duracao)
-- deixava passar duplicadas quando a API devolve duracao vazia (~40/dia), pois
-- NULL não colide em índice único comum. Com o robô re-sincronizando os
-- últimos 3 dias, essas ligações entrariam até 3x. Já aplicada no Supabase em
-- 09/12/2026 (54 cópias removidas antes, mantendo o menor id de cada).
--
-- Obs.: CREATE INDEX CONCURRENTLY não roda dentro de transação — rodar em
-- comandos separados.

DELETE FROM public.discadora_ligacoes d
USING public.discadora_ligacoes o
WHERE d.duracao IS NULL AND o.duracao IS NULL
  AND d.data_registro = o.data_registro
  AND d.usuario_nome = o.usuario_nome
  AND d.telefonia = o.telefonia
  AND d.id > o.id;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS discadora_ligacoes_chave_nnd
  ON public.discadora_ligacoes (data_registro, usuario_nome, telefonia, duracao)
  NULLS NOT DISTINCT;

BEGIN;
ALTER TABLE public.discadora_ligacoes
  DROP CONSTRAINT discadora_ligacoes_data_registro_usuario_nome_telefonia_dur_key;
ALTER TABLE public.discadora_ligacoes
  ADD CONSTRAINT discadora_ligacoes_data_registro_usuario_nome_telefonia_dur_key
  UNIQUE USING INDEX discadora_ligacoes_chave_nnd;
COMMIT;
