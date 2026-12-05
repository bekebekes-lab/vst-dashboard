-- Campos que só a API da EmpresAqui devolve (a BrasilAPI não tem), guardados no cache.
-- Tudo opcional (NULL = a fonte não informou ou ainda não coletado). `fonte` diz de qual API veio
-- a linha ('empresaqui' | 'brasilapi'), pra o robô saber o que ainda pode ser refeito com a melhor fonte.
ALTER TABLE public.cnae_cache
  ADD COLUMN IF NOT EXISTS faturamento          text,      -- faixa de faturamento (ex.: "R$ 50000000,00 a R$ 10000000000,00")
  ADD COLUMN IF NOT EXISTS quadro_funcionarios  text,      -- faixa (ex.: "ACIMA DE 700 COLABORADORES")
  ADD COLUMN IF NOT EXISTS regime_tributario    text,      -- regime mais recente (LUCRO REAL, SIMPLES, ...)
  ADD COLUMN IF NOT EXISTS site                 text,      -- site validado (ou o do cadastro), sem markdown
  ADD COLUMN IF NOT EXISTS whatsapp             text,
  ADD COLUMN IF NOT EXISTS linkedin             text,
  ADD COLUMN IF NOT EXISTS instagram            text,
  ADD COLUMN IF NOT EXISTS facebook             text,
  ADD COLUMN IF NOT EXISTS email_enriquecido    text,      -- e-mail encontrado pelo enriquecimento (o da Receita fica em "email")
  ADD COLUMN IF NOT EXISTS classificacao_empresa text,     -- ex.: "Misto com atuacao B2B relevante"
  ADD COLUMN IF NOT EXISTS tags_empresa         text,
  ADD COLUMN IF NOT EXISTS divida_ativa_qtd     integer,   -- só o RESUMO (quantidade e total); o detalhe das dívidas não é guardado
  ADD COLUMN IF NOT EXISTS divida_ativa_total   numeric,
  ADD COLUMN IF NOT EXISTS fonte                text;
