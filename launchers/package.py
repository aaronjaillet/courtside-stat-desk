# Builds download/CourtsideStatDesk-Mac.zip and download/CourtsideStatDesk-Windows.zip from app/.
#   python3 launchers/package.py      (run from the repo root)
import os, shutil, stat, zipfile, pathlib, plistlib, json, time
ROOT=pathlib.Path(__file__).resolve().parent.parent
SRC=ROOT/'app'; L=ROOT/'launchers'; DIST=ROOT/'build'; OUT=ROOT/'download'
shutil.rmtree(DIST,ignore_errors=True); DIST.mkdir(); OUT.mkdir(exist_ok=True)
# every .js / .json file in app/ plus the folders, so a new module can never be left out
PROG=sorted({f.name for f in SRC.iterdir() if f.suffix in ('.js','.json','.md') and f.name not in ('uno.json','package-lock.json')} | {'public','assets'})
VERSION=json.load(open(SRC/'version.json'))['version']
NAME='Courtside Stat Desk'
def copy_prog(dst):
    dst.mkdir(parents=True)
    for n in PROG:
        s=SRC/n
        (shutil.copytree(s,dst/n) if s.is_dir() else shutil.copy2(s,dst/n))
# ---- Mac app bundle
app=DIST/'mac'/(NAME+'.app')/'Contents'
(app/'MacOS').mkdir(parents=True); (app/'Resources').mkdir()
copy_prog(app/'Resources'/'app')
shutil.copy2(L/'mac_launcher.sh',app/'MacOS'/'CourtsideStatDesk'); os.chmod(app/'MacOS'/'CourtsideStatDesk',0o755)
shutil.copy2(L/'CourtsideStatDesk.icns',app/'Resources'/'CourtsideStatDesk.icns')
plistlib.dump({'CFBundleName':NAME,'CFBundleDisplayName':NAME,'CFBundleExecutable':'CourtsideStatDesk','CFBundleIdentifier':'com.courtsidestatdesk.app',
  'CFBundleIconFile':'CourtsideStatDesk','CFBundlePackageType':'APPL','CFBundleShortVersionString':VERSION,'CFBundleVersion':VERSION,
  'LSMinimumSystemVersion':'10.15','NSHighResolutionCapable':True,'NSDesktopFolderUsageDescription':'Courtside Stat Desk keeps your games, rosters, logos and headshots in Desktop/Courtside Stat Desk.','NSDocumentsFolderUsageDescription':'Courtside Stat Desk moves its folder from Documents to the Desktop the first time it opens.'},open(app/'Info.plist','wb'))
(DIST/'mac'/'Read me first.txt').write_text(open(L/'readme_mac.txt').read())
# ---- Windows folder
w=DIST/'win'/NAME
copy_prog(w/'app'); shutil.copy2(L/'CourtsideStatDesk.ico',w/'app'/'CourtsideStatDesk.ico')
shutil.copy2(L/'win_launcher.vbs',w/(NAME+'.vbs'))
(w/'Read me first.txt').write_text(open(L/'readme_win.txt').read().replace('\n','\r\n'))
def zipdir(root, out):
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        for p in sorted(root.rglob('*')):
            rel=p.relative_to(root)
            if any(x in ('games','output') for x in rel.parts): continue
            zi=zipfile.ZipInfo(str(rel)+('/' if p.is_dir() else ''), date_time=time.localtime()[:6])
            mode=p.stat().st_mode
            zi.external_attr=(stat.S_IMODE(mode)|(stat.S_IFDIR if p.is_dir() else stat.S_IFREG))<<16
            if p.is_dir(): zi.external_attr|=0x10; z.writestr(zi,b'')
            else: zi.compress_type=zipfile.ZIP_DEFLATED; z.writestr(zi,p.read_bytes())
zipdir(DIST/'mac', OUT/'CourtsideStatDesk-Mac.zip')
zipdir(DIST/'win', OUT/'CourtsideStatDesk-Windows.zip')
shutil.rmtree(DIST)
print('built', VERSION)
