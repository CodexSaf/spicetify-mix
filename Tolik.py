"""Local, opt-in Russian voice controls for the Spotify Windows media session."""
import asyncio, hashlib, json, os, queue, random, site, sys, threading, time, wave
from pathlib import Path
import tkinter as tk

HOME = Path(os.environ["LOCALAPPDATA"]) / "MixTolik"
MODEL = HOME / "vosk-model-small-ru-0.22"
site.addsitedir(str(HOME / "packages"))
WAKE = "привет толик"
COMMANDS = {"что играет":"title","следующая":"next","следующий трек":"next",
            "назад":"previous","пауза":"pause","продолжай":"play",
            "играй":"play","представляй песни":"auto","тихий режим":"quiet",
            "выключи микрофон":"stop"}

def install():
    import subprocess, urllib.request, zipfile
    HOME.mkdir(exist_ok=True)
    if not (HOME/"packages"/"vosk").exists():
        subprocess.check_call([sys.executable,"-m","pip","install","--target",str(HOME/"packages"),
            "vosk==0.3.45","sounddevice","winrt-Windows.Media.Control","winrt-Windows.Foundation",
            "winrt-Windows.Foundation.Collections","pywin32"])
    if not MODEL.exists():
        archive=HOME/"ru.zip"
        urllib.request.urlretrieve("https://alphacephei.com/vosk/models/"+MODEL.name+".zip",archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest()!="961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4":
            raise ValueError("Не совпала контрольная сумма модели")
        with zipfile.ZipFile(archive) as z:
            z.extractall(HOME)
    site.addsitedir(str(HOME/"packages"))

def speaker():
    from win32com.client import Dispatch
    v=Dispatch("SAPI.SpVoice")
    try:
        token=Dispatch("SAPI.SpObjectToken")
        token.SetId(r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_ruRU_PavelM")
        v.Voice=token
    except Exception:
        for token in v.GetVoices():
            if "Russian" in token.GetDescription():
                v.Voice=token
                break
    return v

def recognize(rate):
    import vosk
    vosk.SetLogLevel(-1)
    phrases=[WAKE,*COMMANDS,"[unk]"]
    return vosk.KaldiRecognizer(vosk.Model(str(MODEL)),rate,json.dumps(phrases,ensure_ascii=False))

def parse(text,awake):
    text=text.strip()
    if text.startswith(WAKE):
        text=text[len(WAKE):].strip()
        return COMMANDS.get(text,"listen")
    return COMMANDS.get(text) if awake else None

async def spotify(manager):
    return next((s for s in manager.get_sessions() if "spotify" in s.source_app_user_model_id.lower()),None)

async def listen(stop,updates):
    import sounddevice as sd
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager
    manager=await Manager.request_async()
    voice=speaker()
    rate=int(sd.query_devices(kind="input")["default_samplerate"])
    rec=recognize(rate)
    audio=queue.Queue(maxsize=32)
    muted=threading.Event()
    def callback(data,*_):
        if not muted.is_set() and not audio.full():audio.put_nowait(bytes(data))
    def say(text):
        updates.put(text);muted.set()
        try:
            voice.Speak(text,16)
        finally:
            while not audio.empty():audio.get_nowait()
            rec.Reset();muted.clear()
    until=0; auto=False; last=None;check=0
    with sd.RawInputStream(samplerate=rate,blocksize=rate//8,dtype="int16",channels=1,callback=callback):
        updates.put("Слушаю фразу «Привет, Толик»")
        while not stop.is_set():
            await asyncio.sleep(.035)
            now=time.monotonic()
            cmd=None
            if not audio.empty() and rec.AcceptWaveform(audio.get_nowait()):
                cmd=parse(json.loads(rec.Result())["text"],now<until)
            if cmd=="listen":
                say("Я здесь.");until=time.monotonic()+9;continue
            if not cmd and (not auto or now<check):continue
            if cmd:until=0
            if cmd=="stop":break
            if cmd=="quiet":auto=False;say("Тихий режим.");continue
            if cmd=="auto":auto=True;last=None;say("Буду представлять песни.");continue
            check=now+3
            session=await spotify(manager)
            if not session:
                if cmd:say("Запусти музыку в Спотифай.")
                continue
            if cmd in ("play","pause","next","previous"):
                method={"next":"skip_next","previous":"skip_previous"}.get(cmd,cmd)
                ok=await getattr(session,"try_"+method+"_async")()
                if not ok:say("Плеер не принял команду.")
                else:updates.put("Готово. Для следующей команды скажи «Привет, Толик».")
                continue
            song=await session.try_get_media_properties_async()
            current=(song.artist,song.title)
            if song.title and (cmd=="title" or (auto and current!=last)):
                last=current
                say(random.choice(["Сейчас играет","В эфире","Слушаем"])+f" {song.artist}. {song.title}.")

def main():
    root=tk.Tk();root.title("Толик · Mix by CODEXSAF")
    root.configure(bg="#211d2b",padx=28,pady=24)
    stop=threading.Event();updates=queue.Queue();worker=None
    def line(text,size,color="#f7f4ff"):
        element=tk.Label(root,text=text,font=("Segoe UI",size),bg="#211d2b",fg=color,wraplength=390,justify="left")
        element.pack(anchor="w",pady=7);return element
    line("Привет, Толик",23,"#d4b8ff")
    line("Скажи фразу и дождись «Я здесь». На команду есть 9 секунд.",11)
    line("Что играет  ·  Следующая  ·  Назад\nПауза  ·  Продолжай  ·  Представляй песни\nТихий режим  ·  Выключи микрофон",11,"#ffb28e")
    status=line("Микрофон выключен",11)
    def run():
        try:
            install()
            if stop.is_set():return
            import pythoncom
            pythoncom.CoInitialize()
            try:asyncio.run(listen(stop,updates))
            finally:pythoncom.CoUninitialize()
            updates.put("Микрофон выключен")
        except Exception as e:updates.put("Микрофон выключен. "+str(e))
    def toggle():
        nonlocal worker
        if worker and worker.is_alive():
            stop.set();status.config(text="Останавливаю…");return
        stop.clear();status.config(text="Загружаю модель…")
        worker=threading.Thread(target=run,daemon=True);worker.start()
    btn=tk.Button(root,command=toggle,font=("Segoe UI",12,"bold"),bg="#cdb3ff",fg="#241a33",relief="flat",pady=10)
    btn.pack(fill="x",pady=12)
    line("Распознавание выполняется на компьютере. Аудио не сохраняется. Первый запуск загрузит зависимости и русскую модель Vosk.",9)
    def poll():
        while not updates.empty():status.config(text=updates.get_nowait())
        btn.config(text="Выключить микрофон" if worker and worker.is_alive() else "Включить микрофон")
        root.after(200,poll)
    poll();root.mainloop()

if __name__=="__main__":main()
