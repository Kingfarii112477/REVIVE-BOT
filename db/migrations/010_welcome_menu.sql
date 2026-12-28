-- The owner's new welcome message (with the options 1, 2 and 3) is the default in the code. An older welcome saved in
-- the dashboard would hide it, so it is removed once. Later changes in Automation settings are kept as usual.
delete from automation_settings where key = 'welcome_message';
