ALTER TABLE `pipelineStages` MODIFY COLUMN `status` enum('pending','running','complete','partial','error') NOT NULL DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE `grnaCandidates` ADD `hasPolyT` int DEFAULT 0;--> statement-breakpoint
ALTER TABLE `grnaCandidates` ADD `position20G` int DEFAULT 0;--> statement-breakpoint
ALTER TABLE `grnaCandidates` ADD `heuristicScore` double;--> statement-breakpoint
ALTER TABLE `shapResults` ADD `attributionType` enum('tree_shap','heuristic') DEFAULT 'heuristic' NOT NULL;--> statement-breakpoint
ALTER TABLE `shapResults` ADD `modelName` varchar(128);