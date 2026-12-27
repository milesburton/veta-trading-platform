-- Every account shows a realistic display name. Ids are unchanged, so nothing that refers to a
-- user moves. Synthetic traders keep their 🤖 avatar, which still marks them as bots.

UPDATE users.users SET name = 'Marcus Webb'      WHERE id = 'synthetic-trader-equity-high-touch';
UPDATE users.users SET name = 'Hannah Kowalski'  WHERE id = 'synthetic-trader-equity-low-touch';
UPDATE users.users SET name = 'Tom Gallagher'    WHERE id = 'synthetic-trader-fi-voice';
UPDATE users.users SET name = 'Ines Duarte'      WHERE id = 'synthetic-trader-fx-electronic';
UPDATE users.users SET name = 'Daniel Osei'      WHERE id = 'synthetic-trader-fx-high-touch';
UPDATE users.users SET name = 'Chloe Laurent'    WHERE id = 'synthetic-trader-derivatives-high-touch';
UPDATE users.users SET name = 'Ravi Menon'       WHERE id = 'synthetic-trader-derivatives-low-touch';
UPDATE users.users SET name = 'Erik Lindqvist'   WHERE id = 'synthetic-trader-commodities-voice';
UPDATE users.users SET name = 'Sam Whitaker'     WHERE id = 'synthetic-trader-1';
UPDATE users.users SET name = 'Sam Whitaker (watch only)' WHERE id = 'synthetic-trader-1-viewer';
UPDATE users.users SET name = 'Felix Moreau'     WHERE id = 'test-full-trader';
UPDATE users.users SET name = 'Mission Control'  WHERE id = 'admin';

-- Self-registered placeholder accounts from manual testing: names that were only the id or
-- nonsense. Their dependent rows go first (scenarios cascade from users.users).
DELETE FROM users.sessions          WHERE user_id  IN ('a1234', 'z1234', 'testerer');
DELETE FROM users.user_alerts       WHERE user_id  IN ('a1234', 'z1234', 'testerer');
DELETE FROM users.user_preferences  WHERE user_id  IN ('a1234', 'z1234', 'testerer');
DELETE FROM users.shared_workspaces WHERE owner_id IN ('a1234', 'z1234', 'testerer');
DELETE FROM users.trading_limits    WHERE user_id  IN ('a1234', 'z1234', 'testerer');
DELETE FROM users.users WHERE id IN ('a1234', 'z1234', 'testerer') AND auth_source = 'local';
