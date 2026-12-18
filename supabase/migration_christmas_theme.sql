-- Owner ON/OFF switch for Customer Christmas Winter Theme (snowfall, winter arc, Santa WhatsApp button)
alter table public.store_settings
  add column if not exists christmas_theme_enabled boolean not null default false;
