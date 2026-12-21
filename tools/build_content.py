"""Build server/content.json (the single source of program content) from the base content + quizzes.
Quiz options are shuffled deterministically; the server keeps the answers, the browser never sees them."""
import json, random, subprocess, sys, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[1]
base = json.loads((ROOT / 'server/content.base.json').read_text(encoding='utf-8'))

# (question, [correct, wrong, wrong], why) — two per video, in programme order
Q = [
 [("When you notice your attention has wandered, what does the video suggest?", ["Gently bring it back to what you were doing", "Stop the task and try again later", "Push on without pausing"], "Noticing and gently returning is the practice itself."),
  ("Noticing that your mind wandered is…", ["A moment of awareness", "A sign you're doing it wrong", "Something to ignore"], "Every time you notice, you're training attention.")],
 [("When is a good moment for a short pause?", ["Before starting a new task", "Only when you feel exhausted", "Only at the end of the day"], "A pause between tasks helps you choose what comes next."),
  ("What is the pause for?", ["Noticing what you need and choosing your next step", "Checking your phone", "Resting your eyes only"], "It's a moment to check in with yourself.")],
 [("Which helps a new memory stick?", ["Linking it to something you already know", "Reading it once quickly", "Trying not to think about it"], "Connections give new information somewhere to live."),
  ("Occasional forgetting is…", ["A normal part of being human", "Always a warning sign", "Something that can't improve"], "Everyone forgets sometimes, and habits help.")],
 [("A good memory cue for your keys is…", ["One set place, said out loud as you put them down", "Wherever is convenient that day", "Buying spare keys"], "A fixed place plus saying it aloud creates a strong cue."),
  ("Routines help memory because…", ["They take load off your mind", "They make days boring", "They replace memory entirely"], "Routines free up attention for other things.")],
 [("How can stress affect thinking?", ["It can make focus and memory harder", "It always sharpens focus", "It has no effect"], "Stress competes for the same attention you need to think."),
  ("A good first step when you feel tense is…", ["Notice where the tension sits in your body", "Ignore it", "Have more coffee"], "Noticing is the first step to softening.")],
 [("In the calming breath, the out-breath is…", ["Longer than the in-breath", "Shorter than the in-breath", "Held for ten seconds"], "A longer exhale helps the body settle."),
  ("When can you use the calming breath?", ["Anywhere, for example when switching tasks", "Only lying down", "Only before bed"], "It's portable: use it whenever you need it.")],
 [("Good rest supports…", ["Mood and memory", "Only physical energy", "Nothing you can notice"], "Sleep is when the brain consolidates memories."),
  ("A helpful wind-down step is…", ["Dimming the lights and putting a screen away", "Scrolling until you feel sleepy", "A large late meal"], "Lower light and fewer screens signal it's time to rest.")],
 [("A morning anchor from the video is…", ["Getting daylight soon after waking", "Checking emails in bed", "Skipping breakfast"], "Morning light helps set your body clock."),
  ("Routines work best when they are…", ["Gentle and repeatable", "Strict and complicated", "Different every day"], "Small, kind routines are easier to keep.")],
 [("Which counts as helpful movement?", ["Even two minutes of stretching", "Only an hour at the gym", "Only running"], "Every bit of movement counts."),
  ("A 'movement snack' fits best after…", ["Sitting for a while", "Going to bed", "A long walk"], "Short breaks from sitting keep you energised.")],
 [("Why does connection help the mind?", ["Conversation keeps the brain engaged", "It doesn't", "It replaces sleep"], "Talking and listening exercise many thinking skills."),
  ("A small step this week could be…", ["Sending a short message to someone you enjoy", "Waiting for others to call", "Avoiding plans"], "Small reach-outs build connection.")],
 [("Looking back over the weeks helps you…", ["Notice which practices made a difference", "Feel guilty about missed days", "Start over"], "Reflection shows you what works for you."),
  ("Progress is made of…", ["Small steps that add up", "Perfect weeks only", "Big changes only"], "Consistency beats perfection.")],
 [("How many practices does the video suggest keeping?", ["Two, each with a set time and place", "All of them, every day", "None"], "Two well-planned habits are easier to keep."),
  ("Deciding when and where helps because…", ["It turns intentions into habits", "It makes things harder", "It isn't needed"], "A clear plan makes the habit automatic.")],
]

durations = {}
if len(sys.argv) > 1:  # optional: media folder to read real durations from
    for f in pathlib.Path(sys.argv[1]).glob('*.mp4'):
        out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)], capture_output=True, text=True).stdout
        durations[f.stem] = round(float(out), 2)

rng = random.Random(42)
i = 0
for wk in base['weeks']:
    for n, vid in enumerate(wk['videos'], 1):
        vid['id'] = f"w{wk['n']}v{n}"
        if vid['id'] in durations:
            vid['duration'] = durations[vid['id']]
        qs = []
        for q, (prompt, opts, why) in enumerate(Q[i]):
            order = list(range(3)); rng.shuffle(order)
            qs.append({'id': f"{vid['id']}q{q+1}", 'prompt': prompt, 'options': [opts[k] for k in order],
                       'answer': order.index(0), 'why': why})
        vid['quiz'] = qs
        i += 1
(ROOT / 'server/content.json').write_text(json.dumps(base, indent=1, ensure_ascii=False), encoding='utf-8')
print('videos', i, 'durations', len(durations))
