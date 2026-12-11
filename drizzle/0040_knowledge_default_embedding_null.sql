-- 1.0.4 stored the default embedding model by name when it was saved from the panel, which pins the bot to it if the
-- default changes (KNO-D6). Only the model column: a provider chosen for that model is a choice of its own and stays
-- valid with the default. The literal is the default of 1.0.4 and 1.0.5, on purpose: a later default is another model.
UPDATE "kno_settings" SET "embedding_model" = NULL WHERE "embedding_model" = 'qwen/qwen3-embedding-8b';