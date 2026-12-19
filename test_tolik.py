"""Windows smoke tests. Uses synthetic speech and a temporary settings directory."""
import asyncio
import json
import queue
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch
import Tolik as t

class TolikTest(unittest.TestCase):
    def test_gate(self):
        for phrase, command in t.COMMANDS.items():
            self.assertIsNone(t.parse(phrase,False))
            self.assertEqual(t.parse(phrase,True),command)
            self.assertEqual(t.parse(t.WAKE+" "+phrase,False),command)
        self.assertIsNone(t.parse("привет толика",False))
        self.assertEqual(t.parse(t.WAKE,False),"listen")

    def test_gain(self):
        data=t.array("h",[0,2000,-2000,31000,-31000]).tobytes()
        self.assertEqual(t.process_audio(data,50)[0],data)
        self.assertEqual(list(t.array("h",t.process_audio(data,100)[0])),[0,20000,-20000,32767,-32768])
        self.assertEqual(t.process_audio(bytes(100),90)[1],0)

    def test_stream(self):
        import sounddevice as sd
        from win32com.client import Dispatch
        stop=t.threading.Event()
        updates=queue.Queue()
        blocks=[]
        with tempfile.TemporaryDirectory() as folder:
            for i,phrase in enumerate(["пауза","привет толик","выключи микрофон"]):
                path=Path(folder)/f"{i}.wav"
                voice=t.speaker()
                stream=Dispatch("SAPI.SpFileStream")
                stream.Format.Type=18
                stream.Open(str(path),3,False)
                voice.AudioOutputStream=stream
                voice.Speak(phrase,16)
                stream.Close()
                with wave.open(str(path)) as f:
                    blocks.append(f.readframes(f.getnframes())+bytes(64000))
        class FakeInput:
            def __init__(self,**kw):self.cb=kw["callback"]
            def __enter__(self):
                loop=asyncio.get_running_loop()
                for i,data in enumerate(blocks):
                    loop.call_later(.1+i*.7,self.cb,data)
            def __exit__(self,*args):stop.set()
        class Voice:
            def Speak(self,*args):pass
            def WaitUntilDone(self,ms):return True
        with patch.object(sd,"RawInputStream",FakeInput),patch.object(sd,"query_devices",return_value={"default_samplerate":16000}),patch.object(t,"speaker",return_value=Voice()):
            async def run():
                await asyncio.wait_for(t.listen(stop,updates,{"sensitivity":50,"voice":"Павел"}),10)
            asyncio.run(run())
        events=[k for k,_ in updates.queue if k!="level"]
        self.assertEqual(events,["ready","wake","say","listen","wake","off"])
        self.assertTrue(stop.is_set())

if __name__=="__main__":unittest.main()
