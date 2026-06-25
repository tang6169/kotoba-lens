-- 言葉拾い多人版数据库初始化脚本
-- 在 Supabase Dashboard > SQL Editor 中完整执行一次。

create table if not exists public.shared_words (
  id text primary key,
  japanese text not null,
  reading text not null default '',
  meaning text not null,
  default_priority smallint not null default 1 check (default_priority between 1 and 3),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '学习者',
  mastered_count integer not null default 0,
  last_seen timestamptz not null default now()
);

create table if not exists public.user_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  word_id text not null references public.shared_words(id) on delete cascade,
  priority smallint not null default 1 check (priority between 1 and 3),
  mastered boolean not null default false,
  reviews integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, word_id)
);

alter table public.shared_words enable row level security;
alter table public.profiles enable row level security;
alter table public.user_progress enable row level security;

drop policy if exists "Everyone can read shared words" on public.shared_words;
create policy "Everyone can read shared words"
on public.shared_words for select
using (true);

-- 把下面的管理员邮箱替换为你自己的邮箱，然后执行。
-- 如有多位管理员，可添加多个邮箱判断。
drop policy if exists "Admins can insert shared words" on public.shared_words;
create policy "Admins can insert shared words"
on public.shared_words for insert to authenticated
with check ((auth.jwt() ->> 'email') = 'YOUR_ADMIN_EMAIL@example.com');

drop policy if exists "Admins can update shared words" on public.shared_words;
create policy "Admins can update shared words"
on public.shared_words for update to authenticated
using ((auth.jwt() ->> 'email') = 'YOUR_ADMIN_EMAIL@example.com')
with check ((auth.jwt() ->> 'email') = 'YOUR_ADMIN_EMAIL@example.com');

drop policy if exists "Admins can delete shared words" on public.shared_words;
create policy "Admins can delete shared words"
on public.shared_words for delete to authenticated
using ((auth.jwt() ->> 'email') = 'YOUR_ADMIN_EMAIL@example.com');

drop policy if exists "Authenticated users can read profiles" on public.profiles;
create policy "Authenticated users can read profiles"
on public.profiles for select to authenticated
using (true);

drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile"
on public.profiles for insert to authenticated
with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
on public.profiles for update to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "Users can read own progress" on public.user_progress;
create policy "Users can read own progress"
on public.user_progress for select to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users can create own progress" on public.user_progress;
create policy "Users can create own progress"
on public.user_progress for insert to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users can update own progress" on public.user_progress;
create policy "Users can update own progress"
on public.user_progress for update to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own progress" on public.user_progress;
create policy "Users can delete own progress"
on public.user_progress for delete to authenticated
using (auth.uid() = user_id);

-- 首次公共词库数据。
insert into public.shared_words (id, japanese, reading, meaning, default_priority) values
('sample-1', 'ヘルメット', 'へるめっと', '头盔', 3),
('sample-2', '安全靴', 'あんぜんぐつ', '安全鞋', 3),
('sample-3', '手袋', 'てぶくろ', '手套', 3),
('sample-4', '安全帯', 'あんぜんたい', '安全带', 3),
('sample-5', '機械', 'きかい', '机械', 2),
('sample-6', 'クレーン', 'くれーん', '起重机', 2),
('sample-7', '足場', 'あしば', '脚手架', 2),
('sample-8', '安全装置', 'あんぜんそうち', '安全装置', 2),
('sample-9', '消火器', 'しょうかき', '灭火器', 3),
('sample-10', '手洗い', 'てあらい', '洗手', 1),
('sample-11', 'うがい', 'うがい', '漱口', 1),
('sample-12', '整理', 'せいり', '整理', 2),
('sample-13', '整頓', 'せいとん', '整顿', 2),
('sample-14', '清掃', 'せいそう', '清扫', 1),
('sample-15', '清潔', 'せいけつ', '清洁', 1)
on conflict (id) do update set
  japanese = excluded.japanese,
  reading = excluded.reading,
  meaning = excluded.meaning,
  default_priority = excluded.default_priority,
  updated_at = now();
