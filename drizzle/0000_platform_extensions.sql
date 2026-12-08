-- pgvector for knowledge embeddings and pg_trgm for typo-tolerant catalogue search (decision 0004).
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
