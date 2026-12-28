# H1R.11 benchmark

Training profiles include fixture startup, CPU time, peak RSS, replay sampling, filter latency and neural inference and update costs. Checkpoints include the bounded replay, target and online weights, optimizer, HMM, configuration, episode diagnostics and the frozen evaluation. The checkpoint is versioned separately from H1R.10. It validates shape and permitted replay seeds, and the evaluator checks the model digest before and after frozen execution.
