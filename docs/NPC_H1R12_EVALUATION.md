# H1R.12 evaluation

Training uses worlds 73 and 11. Supervised held-out prediction and frozen navigation use 53 and 67, excluded from predictor fitting and DDQN updates. Curriculum checks use 83 and 97. These seeds are familiar from earlier phases, and the present comparison cannot establish broad generalization.

Stage A reports held-out sample counts, binary precision, recall and Brier, reliability bins, displacement and energy MAE, circular heading MAE and masked progress MAE. Stage B compares H1R.8, plain H1R.10 and H1R.11 HMM against the predictive alternatives. R1 requires arrival and accepted local stopping, R2 requires arrival after cue loss and reacquisition, and O3 uses the inherited movement and encounter criteria. Training gates remain 90%, 75% and 75% respectively. Frozen R2/O3 scoring does not unlock later training.
