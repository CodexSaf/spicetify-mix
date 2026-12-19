"""Local, opt-in Russian voice controls for the Spotify Windows media session."""
import asyncio, hashlib, json, os, queue, random, site, sys, threading, time
import ctypes, math, struct, winreg, subprocess, shutil
from array import array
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

def speaker(choice="Павел"):
    from win32com.client import Dispatch
    v=Dispatch("SAPI.SpVoice")
    try:
        token=Dispatch("SAPI.SpObjectToken")
        name="IrinaM" if choice=="Ирина" else "PavelM"
        token.SetId(r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_ruRU_"+name)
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
    rec=vosk.KaldiRecognizer(vosk.Model(str(MODEL)),rate,json.dumps(phrases,ensure_ascii=False))
    rec.SetWords(True)
    return rec

def parse(text,awake):
    text=text.strip()
    if text==WAKE or text.startswith(WAKE+" "):
        text=text[len(WAKE):].strip()
        return COMMANDS.get(text,"listen")
    return COMMANDS.get(text) if awake else None

async def spotify(manager):
    return next((s for s in manager.get_sessions() if "spotify" in s.source_app_user_model_id.lower()),None)

def process_audio(data, sensitivity):
    samples=array('h',data)
    peak=max(abs(min(samples)),max(samples))
    gain=10**((sensitivity-50)/50)
    if peak*gain<65:return bytes(len(data)),0
    if sensitivity!=50:
        samples=array('h',(min(32767,max(-32768,int(s*gain))) for s in samples))
    return samples.tobytes(),min(1,peak*gain/9000)

async def listen(stop,updates,options):
    import sounddevice as sd
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager
    manager=await Manager.request_async()
    choice=options["voice"]
    voice=speaker(choice)
    rate=int(sd.query_devices(kind="input")["default_samplerate"])
    rec=recognize(rate)
    audio=queue.Queue(maxsize=32)
    muted=threading.Event()
    def callback(data,*_):
        if not muted.is_set() and not audio.full():audio.put_nowait(bytes(data))
    def say(text):
        nonlocal voice,choice
        if stop.is_set():return
        if choice!=options["voice"]:
            choice=options["voice"];voice=speaker(choice)
        updates.put(("say",text));muted.set()
        try:
            voice.Speak(text,17)
            while not voice.WaitUntilDone(40):
                if stop.is_set():
                    voice.Speak("",3);break
        finally:
            while not audio.empty():audio.get_nowait()
            rec.Reset();muted.clear()
    until=0; auto=False; last=None;check=0
    with sd.RawInputStream(samplerate=rate,blocksize=rate//8,dtype="int16",channels=1,callback=callback):
        updates.put(("ready","Жду «Привет, Толик»"))
        while not stop.is_set():
            await asyncio.sleep(.035)
            now=time.monotonic()
            cmd=None
            if until and now>=until:
                until=0;updates.put(("idle","Жду «Привет, Толик»"))
            if not audio.empty():
                data,level=process_audio(audio.get_nowait(),options["sensitivity"])
                updates.put(("level",level))
                if rec.AcceptWaveform(data):
                    result=json.loads(rec.Result())
                    text=result["text"]
                    words=result.get("result",[])
                    if text.startswith(WAKE) and any(w["conf"]<.65 for w in words[:2]):continue
                    cmd=parse(text,now<until)
                    if cmd:updates.put(("wake","Слушаю тебя"))
            if cmd=="listen":
                say("Слушаю тебя.");until=time.monotonic()+9
                updates.put(("listen","Скажи команду"));continue
            if not cmd and (not auto or now<check):continue
            if cmd:until=0
            if cmd=="stop":
                updates.put(("off","Микрофон выключен"));break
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
                else:updates.put(("say","Готово"))
                continue
            song=await session.try_get_media_properties_async()
            current=(song.artist,song.title)
            if song.title and (cmd=="title" or (auto and current!=last)):
                last=current
                say(random.choice(["Сейчас играет","В эфире","Слушаем"])+f" {song.artist}. {song.title}.")

CONFIG=HOME/"settings.json"
RUN=r"Software\Microsoft\Windows\CurrentVersion\Run"
APP="MixTolik"
TITLE="Толик · Mix by CODEXSAF"

def save(options):
    HOME.mkdir(exist_ok=True)
    temp=CONFIG.with_suffix(".tmp")
    temp.write_text(json.dumps(options,ensure_ascii=False),encoding="utf-8")
    temp.replace(CONFIG)

def startup(enable=None):
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER,RUN) as key:
        if enable is None:
            try:return bool(winreg.QueryValueEx(key,APP)[0])
            except FileNotFoundError:return False
        if enable:
            target=HOME/"Tolik.py"
            source=Path(__file__).resolve()
            if target.resolve()!=source:shutil.copy2(source,target)
            command=subprocess.list2cmdline([str(Path(sys.executable).with_name("pythonw.exe")),str(target),"--tray"])
            winreg.SetValueEx(key,APP,0,winreg.REG_SZ,command)
        else:
            try:winreg.DeleteValue(key,APP)
            except FileNotFoundError:pass

def icon(active):
    # 32-bit Windows icon, generated locally without an image dependency.
    size=32
    data=bytearray()
    for y in range(size-1,-1,-1):
        for x in range(size):
            rgba=(37,30,51,255) if (x-15.5)**2+(y-15.5)**2<=252 else (0,0,0,0)
            for i,h in enumerate([5,10,6,11,5]):
                if abs(x-6-i*5)<2 and abs(y-16)<=h:
                    rgba=((114,240,172,255) if i<3 else (206,181,255,255)) if active else (152,144,163,255)
            if not active and abs(x+y-31)<2 and 4<=x<=27:rgba=(255,139,112,255)
            r,g,b,a=rgba;data.extend((b,g,r,a))
    payload=struct.pack("<IiiHHIIiiII",40,32,64,1,32,0,len(data),0,0,0,0)+data+bytes(128)
    path=HOME/("on.ico" if active else "off.ico")
    path.write_bytes(struct.pack("<HHHBBBBHHII",0,1,1,32,32,0,0,1,32,len(payload),22)+payload)
    return str(path)

class Tray:
    def __init__(self,actions):
        import win32gui as g, win32api, win32con as c
        self.g,self.c,self.actions=g,c,actions
        self.icons=[g.LoadImage(0,icon(v),c.IMAGE_ICON,32,32,c.LR_LOADFROMFILE) for v in (False,True)]
        self.active=False
        self.restart=g.RegisterWindowMessage("TaskbarCreated")
        self.notify=c.WM_APP+8
        cls=g.WNDCLASS();cls.lpszClassName="MixTolik.Tray";cls.lpfnWndProc=self.proc
        cls.hInstance=win32api.GetModuleHandle(None)
        g.RegisterClass(cls)
        self.hwnd=g.CreateWindow(cls.lpszClassName,APP,0,0,0,0,0,0,0,cls.hInstance,None)
        self.update(False,True)
        self.shortcut=None
        for char in "TM":
            try:
                g.RegisterHotKey(self.hwnd,1,c.MOD_CONTROL|c.MOD_ALT|0x4000,ord(char))
                self.shortcut="Ctrl + Alt + "+char;break
            except g.error:pass
    def update(self,active,add=False):
        self.active=active
        g=self.g
        tip="Толик · "+("микрофон включён" if active else "микрофон выключен")
        g.Shell_NotifyIcon(g.NIM_ADD if add else g.NIM_MODIFY,
            (self.hwnd,1,g.NIF_ICON|g.NIF_MESSAGE|g.NIF_TIP,self.notify,self.icons[int(active)],tip))
    def proc(self,hwnd,msg,w,l):
        g,c=self.g,self.c
        if msg==self.restart:self.update(self.active,True);return 0
        if msg==c.WM_HOTKEY and w==1:self.actions.put(2);return 0
        if msg==self.notify:
            if l==c.WM_LBUTTONUP:self.actions.put(1)
            if l==c.WM_RBUTTONUP:
                menu=g.CreatePopupMenu()
                for i,label in enumerate(["Открыть настройки",("Выключить" if self.active else "Включить")+" микрофон","Завершить работу"],1):
                    g.AppendMenu(menu,c.MF_STRING,i,label)
                g.SetForegroundWindow(hwnd)
                cmd=g.TrackPopupMenu(menu,c.TPM_RETURNCMD|c.TPM_RIGHTBUTTON,*g.GetCursorPos(),0,hwnd,None)
                g.DestroyMenu(menu)
                if cmd:self.actions.put(cmd)
            return 0
        if msg==c.WM_APP+9:self.actions.put(1);return 0
        return g.DefWindowProc(hwnd,msg,w,l)
    def close(self):
        g=self.g
        if self.shortcut:g.UnregisterHotKey(self.hwnd,1)
        g.Shell_NotifyIcon(g.NIM_DELETE,(self.hwnd,1))
        g.DestroyWindow(self.hwnd)
        for handle in self.icons:g.DestroyIcon(handle)

def main():
    kernel=ctypes.WinDLL("kernel32",use_last_error=True)
    kernel.CreateMutexW.restype=ctypes.c_void_p
    mutex=kernel.CreateMutexW(None,False,"Local\\MixTolik.Tray")
    if ctypes.get_last_error()==183:
        hwnd=ctypes.windll.user32.FindWindowW("MixTolik.Tray",APP)
        if hwnd:ctypes.windll.user32.PostMessageW(hwnd,0x8009,0,0)
        return
    root=tk.Tk();root.withdraw();root.title(TITLE)
    HOME.mkdir(exist_ok=True)
    options={"voice":"Павел","sensitivity":50,"enabled":False,"popup":True}
    if CONFIG.exists():
        try:options.update(json.loads(CONFIG.read_text(encoding="utf-8")))
        except (ValueError,OSError):pass
    if not (HOME/"packages"/"win32").exists():
        from tkinter import messagebox
        if not messagebox.askyesno(TITLE,"Скачать компоненты Толика и русскую модель Vosk? Микрофон останется выключенным."):return
        install()
    updates=queue.Queue();actions=queue.Queue();stop=threading.Event()
    tray=Tray(actions)
    if "--enable-startup" in sys.argv:
        startup(True);options["enabled"]=True;save(options)
    elif startup() and Path(__file__).resolve()!=(HOME/"Tolik.py").resolve():
        startup(True)
    root.iconbitmap(icon(False))
    bg="#191620";panel="#292333";ink="#f8f6ff";lav="#c8afff";mint="#75edb0"
    root.configure(bg=bg,padx=22,pady=18)
    root.resizable(False,False)
    def label(parent,text,size=10,color=ink,bold=False):
        w=tk.Label(parent,text=text,font=("Segoe UI",size,"bold" if bold else "normal"),fg=color,bg=parent["bg"],anchor="w",justify="left",wraplength=415)
        w.pack(fill="x",pady=3);return w
    def button(parent,text,fn,accent=False):
        return tk.Button(parent,text=text,command=fn,bg=lav if accent else panel,fg=bg if accent else ink,
            activebackground="#e2d4ff",activeforeground=bg,relief="flat",bd=0,padx=12,pady=8,font=("Segoe UI",10,"bold"),cursor="hand2")
    label(root,"Привет, Толик",21,lav,True)
    status=label(root,"Микрофон выключен",11)
    bar=tk.Canvas(root,bg=bg,width=422,height=36,highlightthickness=0);bar.pack(fill="x")
    pop=tk.Toplevel(root);pop.withdraw();pop.overrideredirect(True);pop.configure(bg=panel)
    pop.attributes("-topmost",True)
    wave=tk.Canvas(pop,bg=panel,height=64,width=330,highlightthickness=0);wave.pack()
    caption=label(pop,"Слушаю тебя",12,ink,True);caption.config(anchor="center",wraplength=300,justify="center",pady=8)
    pop.update_idletasks()
    user32=ctypes.windll.user32
    handle=user32.GetParent(pop.winfo_id()) or pop.winfo_id()
    user32.SetWindowLongW(handle,-20,user32.GetWindowLongW(handle,-20)|0x08000080)
    until=0;level=0;worker=None;closing=False
    def popup(text,duration):
        nonlocal until
        if not options["popup"]:return
        until=time.monotonic()+duration
        caption.config(text=text);pop.update_idletasks()
        rect=(ctypes.c_long*4)()
        user32.SystemParametersInfoW(48,0,ctypes.byref(rect),0)
        x=rect[2]-350;y=rect[3]-pop.winfo_reqheight()-22
        pop.geometry(f"+{max(0,x)}+{max(0,y)}")
        pop.deiconify()
        user32.SetWindowPos(handle,-1,x,y,0,0,0x11)
    def draw(canvas,amount):
        canvas.delete("all");t=time.monotonic();width=int(canvas["width"]);h=int(canvas["height"])//2
        for i in range(39):
            x=(i+.5)*width/39
            dy=1.6+(h-4)*amount*(.4+.6*abs(math.sin(i*.22+t*3)))*(.6+.4*math.cos(i*.51-t*6))
            canvas.create_line(x,h-dy,x,h+dy,width=4,capstyle="round",fill=(lav if i<20 else mint) if amount else "#51495f")
    def run():
        try:
            install()
            if stop.is_set():return
            import pythoncom
            pythoncom.CoInitialize()
            try:asyncio.run(listen(stop,updates,options))
            finally:pythoncom.CoUninitialize()
        except Exception as e:updates.put(("error",str(e)))
        finally:updates.put(("done",None))
    def toggle():
        nonlocal worker
        if worker:
            options["enabled"]=False;save(options);stop.set()
            status.config(text="Выключаю микрофон…");btn.config(state="disabled");return
        options["enabled"]=True;save(options);stop.clear()
        status.config(text="Подключаю микрофон…")
        btn.config(text="Выключить микрофон")
        worker=threading.Thread(target=run,daemon=True);worker.start()
    btn=button(root,"Включить микрофон",toggle,True);btn.pack(fill="x",pady=6)
    label(root,(tray.shortcut+"   ·   включить или выключить микрофон Толика") if tray.shortcut else "Горячие клавиши заняты. Используй меню в трее.",9,"#d4cddf")
    sensitivity=label(root,"Чувствительность",11,ink,True)
    def change(n):
        options["sensitivity"]=int(n);sensitivity.config(text="Чувствительность  ·  "+str(n)+"%");save(options)
    scale=tk.Scale(root,from_=0,to=100,orient="horizontal",showvalue=False,bg=lav,troughcolor=panel,bd=0,highlightthickness=0,sliderrelief="flat",command=change)
    scale.set(options["sensitivity"]);scale.pack(fill="x",pady=6);change(scale.get())
    row=tk.Frame(root,bg=bg);row.pack(fill="x",pady=6)
    voicebtn={}
    def choose(name):
        options["voice"]=name;save(options)
        for v,w in voicebtn.items():w.config(bg=lav if v==name else panel,fg=bg if v==name else ink)
    for name in ("Павел","Ирина"):
        voicebtn[name]=button(row,name,lambda n=name:choose(n));voicebtn[name].pack(side="left",expand=True,fill="x",padx=2)
    choose(options["voice"])
    button(row,"Проверить волну",lambda:popup("Слушаю тебя",3)).pack(side="left",padx=2)
    def setting(text,initial,fn):
        var=tk.BooleanVar(value=initial)
        tk.Checkbutton(root,text=text,variable=var,command=lambda:fn(var.get()),bg=bg,fg=ink,activebackground=bg,activeforeground=lav,selectcolor=panel,anchor="w",font=("Segoe UI",10)).pack(fill="x",pady=2)
    def animate(enabled):
        options["popup"]=enabled;save(options)
        if not enabled:pop.withdraw()
    setting("Показывать волну при обращении",options["popup"],animate)
    setting("Запускать в трее при входе в Windows",startup(),startup)
    label(root,"После «Слушаю тебя» есть 9 секунд. Скажи «Что играет», «Следующая», «Назад», «Пауза» или «Продолжай».",10,"#ffbc9b")
    label(root,"Крестик сворачивает в трей. Аудио обрабатывается локально и не записывается.",9,"#c0b9cc")
    def show():
        root.deiconify();root.lift();root.focus_force()
    def quit_app():
        nonlocal closing
        closing=True;stop.set();pop.withdraw()
    footer=tk.Frame(root,bg=bg);footer.pack(fill="x",pady=6)
    button(footer,"Свернуть в трей",root.withdraw).pack(side="left")
    button(footer,"Выйти",quit_app).pack(side="right")
    root.protocol("WM_DELETE_WINDOW",root.withdraw)
    error=None
    def poll():
        nonlocal until,level,worker,error
        while not actions.empty():
            action=actions.get_nowait()
            if not closing:{1:show,2:toggle,3:quit_app}[action]()
        while not updates.empty():
            event,value=updates.get_nowait()
            if event=="done":
                worker=None;tray.update(False);level=0;until=0
                btn.config(text="Включить микрофон",state="normal")
                status.config(text=error or "Микрофон выключен",fg=ink);error=None
            elif event=="error":
                error="Не удалось запустить Толика. "+value;show()
            elif event=="off":
                options["enabled"]=False;save(options)
            elif event=="level":level=value
            elif event=="ready":
                tray.update(True);status.config(text=value,fg=mint)
            elif event in ("wake","say","listen"):
                popup(value,9 if event=="listen" else 2.4)
            elif event=="idle":until=0
        if closing and not worker:
            tray.close();root.destroy();return
        if root.winfo_viewable():draw(bar,math.sqrt(level))
        if until>time.monotonic():draw(wave,.55+.45*math.sqrt(level))
        elif pop.winfo_viewable():pop.withdraw()
        root.after(45 if root.winfo_viewable() or pop.winfo_viewable() else 120,poll)
    if "--tray" not in sys.argv:show()
    if options["enabled"]:toggle()
    poll();root.mainloop()

if __name__=="__main__":main()
