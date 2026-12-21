"""Generate placeholder lesson videos (H.264 + AAC, fast-start MP4) with ffmpeg.
Each uses its week's photo with a slow zoom, title cards and a soft ambient tone.
Usage: python tools/make_videos.py [only_id]"""
import json, pathlib, shutil, subprocess, sys, tempfile, textwrap
ROOT = pathlib.Path(__file__).resolve().parents[1]
content = json.loads((ROOT / 'server/content.json').read_text(encoding='utf-8'))
OUT = ROOT / 'media'; OUT.mkdir(exist_ok=True)
FONTS = pathlib.Path('C:/Windows/Fonts')
FPS, W, H = 24, 960, 540
NOTES = [220.0, 196.0, 246.94, 174.61, 207.65, 233.08]  # root note per week

only = sys.argv[1] if len(sys.argv) > 1 else None
with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    for f in ('georgia.ttf', 'seguisb.ttf', 'arial.ttf'):
        shutil.copy(FONTS / f, tmp / f)
    for wk in content['weeks']:
        img = ROOT / wk['image']['src']
        for n, vid in enumerate(wk['videos'], 1):
            vid_id = vid['id']
            if only and vid_id != only:
                continue
            dur = 60 + ((wk['n'] * 7 + n * 11) % 29)        # 60–88 s placeholder lengths
            frames = dur * FPS
            texts = {
                'label': f"WEEK {wk['n']}  ·  VIDEO {n}",
                'title': vid['title'],
                'about': '\n'.join(textwrap.wrap(vid['about'], 46)),
                'ref': '\n'.join(textwrap.wrap(vid['reflection']['body'], 46)),
                'brand': 'ReMind by Her  ·  sample lesson video',
            }
            for k, v in texts.items():
                (tmp / f'{k}.txt').write_bytes(v.encode('utf-8'))
            a, b = round(dur * 0.30), round(dur * 0.62)
            vf = (
                f"scale=1920:-2,zoompan=z='min(zoom+0.0005,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={W}x{H}:fps={FPS},"
                "eq=brightness=-0.06:saturation=0.9,"
                f"drawbox=x=0:y=ih*0.55:w=iw:h=ih*0.45:color=0x240D14@0.62:t=fill,"
                f"drawtext=fontfile=seguisb.ttf:textfile=label.txt:fontcolor=0xF1D2D7:fontsize=18:x=48:y=h*0.62:alpha='min(1,t/1.2)',"
                f"drawtext=fontfile=georgia.ttf:textfile=title.txt:fontcolor=white:fontsize=40:x=48:y=h*0.62+34:alpha='min(1,max(0,(t-0.4)/1.2))',"
                f"drawtext=fontfile=arial.ttf:textfile=about.txt:fontcolor=0xFFFFFF@0.9:fontsize=20:line_spacing=7:x=48:y=h*0.62+96:enable='lt(t,{a})',"
                f"drawtext=fontfile=arial.ttf:textfile=ref.txt:fontcolor=0xFFFFFF@0.9:fontsize=20:line_spacing=7:x=48:y=h*0.62+96:enable='between(t,{a},{b})',"
                f"drawtext=fontfile=arial.ttf:textfile=brand.txt:fontcolor=0xFFFFFF@0.65:fontsize=14:x=w-tw-32:y=h-34,"
                f"fade=t=in:st=0:d=1,fade=t=out:st={dur - 1.2}:d=1.2,format=yuv420p"
            )
            f0 = NOTES[wk['n'] - 1] * (1 if n == 1 else 1.122)
            aexpr = (f"0.06*sin(2*PI*{f0:.2f}*t)*(0.65+0.35*sin(2*PI*0.08*t))"
                     f"+0.04*sin(2*PI*{f0 * 1.26:.2f}*t)*(0.6+0.4*sin(2*PI*0.05*t+1))"
                     f"+0.035*sin(2*PI*{f0 * 1.5:.2f}*t)*(0.6+0.4*sin(2*PI*0.06*t+2))")
            cmd = ['ffmpeg', '-y', '-v', 'error', '-loop', '1', '-i', str(img),
                   '-f', 'lavfi', '-i', f"aevalsrc='{aexpr}':s=44100:d={dur}",
                   '-vf', vf, '-af', f"afade=t=in:d=2,afade=t=out:st={dur - 2}:d=2",
                   '-t', str(dur), '-c:v', 'libx264', '-preset', 'medium', '-crf', '30', '-profile:v', 'main',
                   '-g', str(FPS * 2), '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart',
                   str(OUT / f'{vid_id}.mp4')]
            subprocess.run(cmd, cwd=tmp, check=True)
            print(vid_id, dur, 's', round((OUT / f'{vid_id}.mp4').stat().st_size / 1e6, 2), 'MB')
