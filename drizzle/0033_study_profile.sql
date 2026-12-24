-- Optional structured study metadata. Existing submissions and signed records stay untouched.
ALTER TABLE `applications` ADD COLUMN IF NOT EXISTS `studyProfileJson` mediumtext NULL;
