# Times

Two parts that never mix: what was measured on a Mac, and an empty sheet for a TV. Nothing in the first part says how fast a TV is, whether LG's Home shows first, or whether Native is faster than Classic or Luma.

## 1. On a Mac

An Apple Silicon Mac, release build, with nothing else running, on mains power. A made-up TV, the real service code. Times in ms from the start of the program: the middle, the worst in brackets. A press counts only when Home received that press, handled it and drew because of it, and Home's own file `times.txt` says the same.

| Case | Counted | Apps on the first picture | First picture | Controls | Dock shown | An app opens | Key waits | Home's part, to the picture |
|---|---|---|---|---|---|---|---|---|
| New TV, service well | 12 of 12 | 0 | 166 (199) | 166 (199) | 274 (316) | 274 (316) | 8 (54) | 2 (7) |
| New TV, service answers after 400 ms | 12 of 12 | 0 | 173 (210) | 173 (210) | 594 (625) | 594 (625) | 1 (2) | 2 (10) |
| New TV, no service | 12 of 12 | 0 | 174 (218) | 174 (218) | never | never | 0 (0) | 4 (12) |
| New TV, service takes the connection and is silent | 12 of 12 | 0 | 175 (191) | 175 (191) | never | never | 0 (0) | 4 (5) |
| Used TV, service well | 12 of 12 | 2 | 206 (223) | 206 (223) | 206 (223) | 273 (293) | 67 (77) | 3 (5) |
| Used TV, service answers after 400 ms | 12 of 12 | 2 | 200 (242) | 200 (242) | 200 (242) | 557 (573) | 64 (79) | 3 (4) |
| Used TV, no service | 12 of 12 | 2 | 209 (220) | 209 (220) | 209 (220) | never | 66 (77) | 3 (6) |
| Used TV, service takes the connection and is silent | 12 of 12 | 2 | 206 (237) | 206 (237) | 206 (237) | never | 59 (74) | 3 (6) |

- 96 starts, all of them counted. None opened an app by itself.
- "Controls" says that the toolbar with the way to LG Home, Luma and Home Chooser takes a press. "Dock shown" is only drawn: a used TV without its service shows the dock it kept, and no app opens from it.
- Without a service a new TV has no dock. Its toolbar works.
- The program before this one gave 175 to 256 ms in four runs of the very same file, on battery. That is the spread of the machine, and no limit should hang on it.

| Away and back, 4000 times with 300 apps | Service stays | Service is ended on the way |
|---|---|---|
| In front again to a picture | 0.6 (24.8) | 0.3 (4.9) |
| Key to picture | 1.0 (10.7) | 0.7 (37.3) |
| Memory, most and at the end, MB | 148, 94 | 115, 95 |

In the second run the service was told to end after 490 returns. 2 returns fell between that and the moment when its process was gone and its port refused connections, and count for neither side. 3508 came after it. Each return has the times of its picture and of its answered key, and is put on a side by them, not by a share of the run. These counts say that Home goes on without its service. They say nothing about how a TV shows a return, about the remote, or about apps, films and inputs that were in front.

1092 pictures in one process: 134 MB after the first of the twelve rounds and 130 MB after the last. A picture with 1500 apps: 46 ms.

To make them again, on a Mac on which nothing else runs, from `native/`:

```sh
. ./env.sh && cargo build --release --offline --locked && node tools/starts.mjs
```

It refuses to begin while something is being built or with a program older than its source, and keeps every single run in `target/starts.json`.

## 2. On a TV (empty)

For the approved trial only, after [TRIAL.md](TRIAL.md) part 3. Same Quick Start+ setting, same apps and inputs, same day for all three. Write down every sample, also a failed one, with what went wrong. `trial.sh measure` begins a session, `trial.sh times` reads that one and no other. Once measuring is off, give it the number of the session. Times from a film: count frames from the press on the remote.

Session number: ____ · Candidate: ____ · Firmware: ____ · Quick Start+: ____ · Frames per second of the film: ____

The same numbers can go into a table that a program reads: `node tools/timing.mjs --sheet 2027-01-15-a > my.csv` makes an empty one, and `node tools/timing.mjs my.csv` writes the report, with the middle, the worst, what is missing, and the same run of two Homes side by side. Write 0 when LG's Home was not seen, and leave empty what nobody looked at. LG's Home cannot have been there for longer than the start took. The report first counts how often each Home came, how often an arrow worked, and how often LG's Home came, did not come, or nobody looked, also in tries that failed. A try that failed stays in: `no-picture` (this Home never came), `other-home` (another one came), `not-filmed` (no film, or it ends before the first picture), `no-answer` (it came, and no arrow moved anything) or `restarted` (fill in what was seen before). Quick Start+ on or off goes into its own column and its own part of the report. It takes no other words, so nothing about you or your apps can get in, and it names no winner.

**Five starts from fully off** (film, s)

| | 1 | 2 | 3 | 4 | 5 | Good | Middle | Worst |
|---|---|---|---|---|---|---|---|---|
| Native: power press to Home | | | | | | | | |
| Native: LG's Home seen before it, for how long | | | | | | | | |
| Native: first arrow that moves the focus | | | | | | | | |
| Classic: power press to Home | | | | | | | | |
| Classic: LG's Home seen before it, for how long | | | | | | | | |
| Classic: first arrow that moves the focus | | | | | | | | |
| Luma: power press to Home | | | | | | | | |
| Luma: LG's Home seen before it, for how long | | | | | | | | |
| Luma: first arrow that moves the focus | | | | | | | | |

**Ten returns from an app** (film, s)

| | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Good | Middle | Worst |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Native: Home button to picture | | | | | | | | | | | | | |
| Classic: Home button to picture | | | | | | | | | | | | | |
| Luma: Home button to picture | | | | | | | | | | | | | |

**Native's own numbers** (`trial.sh times`). Here nothing is taken out: they count from the start of the program.

| | Samples | Middle | Best | Longest |
|---|---|---|---|---|
| Start of the program to its first picture, ms | | | | |
| Start of the program to an app to open, ms | | | | |
| Power-on to its first picture, s | | | | |
| In front again to a picture, ms | | | | |
| Button to a picture, ms | | | | |
| Memory at the first picture, KB | | | | |
| First pictures without an app in the dock | | | | |

**Seen earlier, not a sample:** Luma was once noted at roughly 15 seconds. It was not taken under these conditions and does not go into the table.
