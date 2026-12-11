-- Example teams, a dashboard and challenges, for trying the board out. Safe to skip entirely.
--
-- THIS REPOSITORY IS PUBLIC. Every code and flag below is a throwaway example and is meant
-- to be read. Never load this file into the database of a real event: anyone could read
-- these codes and join as a team. Never commit a real event's flags or codes here either.
-- Add real teams, dashboards and challenges through the Admin tab on the live site, which
-- writes them straight to D1.
--
-- Flags live only in the challenges table and are never sent to a student's browser.

INSERT OR REPLACE INTO teams (id, name, code, created_at) VALUES
  ('t01', 'Null Pointers',   'R7KDMQ', 1765310000000),
  ('t02', 'Segfault Squad',  'M3QXTA', 1765310001000),
  ('t03', 'The Packet Rats', 'V9TLHC', 1765310002000),
  ('t04', 'Rubber Duckies',  'H4NPWE', 1765310003000);

INSERT OR REPLACE INTO dashboards (id, name, code, created_at) VALUES
  ('d01', 'Front whiteboard', 'WALL77', 1765310000000);

INSERT OR REPLACE INTO challenges (id, title, category, points, description, flag, ignore_case, visible, created_at) VALUES
  ('ch01', 'Caesar Salad', 'Crypto', 50,
   'Thirteen letters to the right scrambled this. Put it back.' || char(10) || char(10) || 'synt{ebg13_vf_abg_rapelcgvba}',
   'flag{rot13_is_not_encryption}', 1, 1, 1765310000000),

  ('ch02', 'Breakfast Encoding', 'Crypto', 50,
   'This is not encryption, it is just a way of writing bytes as text. The equals sign at the end is a hint.' || char(10) || char(10) || 'ZmxhZ3tiYXNlNjRfaXNfbm90X2FfY2lwaGVyfQ==',
   'flag{base64_is_not_a_cipher}', 1, 1, 1765310001000),

  ('ch03', 'Magic Numbers', 'Forensics', 75,
   'A file called notes.txt starts with the bytes 89 50 4E 47 0D 0A 1A 0A. The name is a lie. What kind of file is it really?' || char(10) || char(10) || 'Submit flag{ext} with the three-letter extension in lowercase.',
   'flag{png}', 1, 1, 1765310002000),

  ('ch04', 'Crumbs', 'Web', 75,
   'A server hands a browser a cookie using one HTTP response header. Name that header, exactly as it is spelled on the wire, in lowercase.' || char(10) || char(10) || 'Submit it as flag{header-name}.',
   'flag{set-cookie}', 1, 1, 1765310003000),

  ('ch05', 'Knock Knock', 'Recon', 100,
   'An nmap scan comes back with 22, 443 and 3306 open. Two of those you can guess. Name the service that listens on 3306 by its usual name, lowercase.' || char(10) || char(10) || 'Submit it as flag{service}.',
   'flag{mysql}', 1, 1, 1765310004000),

  ('ch06', 'Hash Browns', 'Crypto', 125,
   'Someone protected a four-digit PIN with MD5 and called it secure:' || char(10) || char(10) || 'e48e13207341b6bffb7fb1622282247b' || char(10) || char(10) || 'There are only ten thousand of them. Find the PIN and submit flag{pin}.',
   'flag{1337}', 1, 1, 1765310005000);
