-- An activity whose heart rate never reached the watch's zone 1 comes back with
-- five zeros. They were stored as "no zone times"; they are zone times.
UPDATE `garmin_activities` SET `zone_sec` = '0,0,0,0,0'
WHERE `zone_sec` IS NULL AND json_type(`raw`, '$.hrTimeInZone_1') IN ('integer', 'real');
