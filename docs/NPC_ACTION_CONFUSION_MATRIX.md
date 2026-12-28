# Action confusion matrices

Rows are teacher labels and columns are frozen student predictions in order WALK_FORWARD, TURN_LEFT, TURN_RIGHT, STOP, REST. Accuracy and STOP rate use observed counts only. Precision uses predicted support, recall uses teacher support, and F1 uses their sum. Undefined rates are null. Macro F1 and balanced accuracy average their defined classes. Turn recall pools both turn classes and counts a left/right reversal as incorrect.

The teacher-controlled cohort measures student predictions on observations reached by the teacher. The student-controlled cohort measures predictions on observations reached by the student itself, with labels computed by the same frozen teacher. Breakdowns use cue visibility, remembered occlusion, a current obstacle probe, a preceding rejected walk, disagreement at the preceding decision, or curriculum stage. A disagreement identifies a difference from the teacher and can occur on an otherwise valid action. Empty strata remain empty.


| Student | Teacher-controlled accuracy | Student-controlled accuracy | Student macro F1 | Balanced accuracy | STOP prediction rate | WALK recall | TURN recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| H1R.13 BC | 92.01% | 60.42% | 53.21% | 60.66% | 0.00% | 98.63% | 78.46% |
| H1R.14 compass + balanced BC | 88.19% | 60.07% | 50.27% | 55.93% | 4.51% | 93.06% | 75.61% |
| H1R.14 unweighted DAgger | 84.72% | 43.75% | 57.14% | 58.30% | 53.13% | 33.52% | 51.61% |
| H1R.14 balanced DAgger | 89.93% | 67.01% | 68.23% | 67.41% | 59.38% | 49.19% | 48.00% |

## H1R.13 BC

teacherForced (n=288)

```text
75 1 0 0 0
8 17 5 0 0
1 0 19 0 0
6 0 2 154 0
0 0 0 0 0
```


studentControlled (n=288)

```text
72 1 0 0 0
0 80 0 0 0
26 2 22 0 0
80 1 4 0 0
0 0 0 0 0
```

## H1R.14 compass + balanced BC

teacherForced (n=288)

```text
69 5 2 0 0
8 17 5 0 0
1 5 14 0 0
2 3 3 154 0
0 0 0 0 0
```


studentControlled (n=288)

```text
67 3 2 0 0
0 87 0 0 0
26 4 6 0 0
75 4 1 13 0
0 0 0 0 0
```

## H1R.14 unweighted DAgger

teacherForced (n=288)

```text
65 0 0 11 0
10 12 5 3 0
4 5 11 0 0
6 0 0 156 0
0 0 0 0 0
```


studentControlled (n=288)

```text
60 0 0 119 0
2 10 0 0 0
28 0 22 0 0
13 0 0 34 0
0 0 0 0 0
```

## H1R.14 balanced DAgger

teacherForced (n=288)

```text
67 0 0 9 0
8 14 5 3 0
1 0 19 0 0
3 0 0 159 0
0 0 0 0 0
```


studentControlled (n=288)

```text
61 0 0 63 0
0 15 0 0 0
26 0 9 0 0
6 0 0 108 0
0 0 0 0 0
```


[Per-class precision, recall, F1 and scenario strata](performance/h1r14/dagger-evaluation.json)
