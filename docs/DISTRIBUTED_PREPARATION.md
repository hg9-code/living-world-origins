# Local contracts for later review

ComputeNode, TrainingJob, TrainingJobScheduler, ModelUpdate and CheckpointStore in src/workers/storage.ts describe capabilities, budgets, checkpoint references and local jobs. ModelEvaluator in models.ts compares two checkpoints. Protocol v1 defines typed batches and evaluation results. These contracts operate locally only.

Before accepting external inputs, define consent, authentication, rate and decompression limits, provenance, globally unique policy references, private experience redaction, replay protection, independent evaluation and abuse tests. Recompute checks locally. A checksum alone cannot establish authorship. Never execute supplied code. There is no discovery, signaling, WebRTC, peer aggregation or consensus.
