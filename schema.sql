-- Supabase SQL schema for AI Video Generator
CREATE TABLE IF NOT EXISTS public.videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt text NOT NULL,
  language text NOT NULL CHECK (language IN ('hi', 'en', 'mr')),
  title text,
  scenes jsonb,
  video_url text,
  cloudinary_public_id text,
  status text DEFAULT 'processing',
  created_at timestamptz DEFAULT now()
);

-- Optional index for fetching latest videos ordered by created_at desc
CREATE INDEX IF NOT EXISTS idx_videos_created_at ON public.videos (created_at DESC);
