begin;

create schema if not exists kowalski_bingo_private;

create table if not exists kowalski_bingo_private.round (
  singleton boolean primary key default true check (singleton),
  id uuid not null default gen_random_uuid(),
  next_rank integer not null default 1
);
insert into kowalski_bingo_private.round (singleton) values (true) on conflict do nothing;

create table if not exists kowalski_bingo_private.players (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique,
  name text not null check (char_length(name) between 2 and 24),
  card integer[] not null,
  marks integer[] not null default '{}',
  line integer[] not null default '{}',
  started boolean not null default false,
  rerolled boolean not null default false,
  rank integer unique
);
create unique index if not exists kowalski_player_name on kowalski_bingo_private.players (lower(name));
alter table kowalski_bingo_private.round enable row level security;
alter table kowalski_bingo_private.players enable row level security;
revoke all on schema kowalski_bingo_private from public, anon, authenticated;
revoke all on all tables in schema kowalski_bingo_private from public, anon, authenticated;

create or replace function public.kowalski_bingo(
  p_action text,
  p_token uuid default null,
  p_name text default null,
  p_position integer default null,
  p_checked boolean default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  player kowalski_bingo_private.players%rowtype;
  clean_name text;
  next_card integer[];
  result jsonb;
begin
  if p_action is null or p_action not in ('get', 'join', 'reroll', 'mark') then
    raise exception 'unknown_action';
  end if;

  if p_action <> 'get' then
    if p_token is null then raise exception 'join_required'; end if;
    -- Serialize writes and award ranks in the order the database accepts completed cards.
    perform 1 from kowalski_bingo_private.round where singleton for update;
    select * into player from kowalski_bingo_private.players where token = p_token;

    if p_action = 'join' and player.id is null then
      clean_name := btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
      if char_length(clean_name) not between 2 and 24 then raise exception 'invalid_name'; end if;
      if exists (select 1 from kowalski_bingo_private.players where lower(name) = lower(clean_name)) then
        raise exception 'name_taken';
      end if;
      if (select count(*) from kowalski_bingo_private.players) >= 150 then
        raise exception 'round_full';
      end if;
      insert into kowalski_bingo_private.players (token, name, card)
      select p_token, clean_name, array_agg(field order by random())
      from generate_series(0, 15) as valueset(field);
    elsif p_action <> 'join' and player.id is null then
      raise exception 'join_required';
    elsif p_action = 'reroll' and not player.started and not player.rerolled then
      loop
        select array_agg(field order by random()) into next_card from generate_series(0, 15) as valueset(field);
        exit when next_card <> player.card;
      end loop;
      update kowalski_bingo_private.players
      set card = next_card, rerolled = true
      where id = player.id;
    elsif p_action = 'mark' and player.rank is null then
      if p_position is null or p_position not between 0 and 15 or p_checked is null then
        raise exception 'invalid_mark';
      end if;
      if p_checked then
        player.started := true;
        if not (p_position = any(player.marks)) then
          player.marks := array_append(player.marks, p_position);
        end if;
      else
        player.marks := array_remove(player.marks, p_position);
      end if;
      select candidate.line into player.line
      from (values
        (1, array[0,1,2,3]), (2, array[4,5,6,7]), (3, array[8,9,10,11]), (4, array[12,13,14,15]),
        (5, array[0,4,8,12]), (6, array[1,5,9,13]), (7, array[2,6,10,14]), (8, array[3,7,11,15]),
        (9, array[0,5,10,15]), (10, array[3,6,9,12])
      ) as candidate(priority, line)
      where candidate.line <@ player.marks
      order by candidate.priority limit 1;
      if player.line is not null then
        update kowalski_bingo_private.round set next_rank = next_rank + 1
        where singleton returning next_rank - 1 into player.rank;
      end if;
      update kowalski_bingo_private.players
      set marks = player.marks, line = coalesce(player.line, '{}'), started = player.started, rank = player.rank
      where id = player.id;
    end if;
  end if;

  select jsonb_build_object(
    'round', r.id,
    'self', (select to_jsonb(p) - 'token' from kowalski_bingo_private.players p where p.token = p_token),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'rank', rank) order by id)
      from kowalski_bingo_private.players
    ), '[]'::jsonb)
  ) into result from kowalski_bingo_private.round r where r.singleton;
  return result;
end;
$$;

revoke all on function public.kowalski_bingo(text, uuid, text, integer, boolean) from public;
grant execute on function public.kowalski_bingo(text, uuid, text, integer, boolean) to anon, authenticated;
notify pgrst, 'reload schema';

commit;
