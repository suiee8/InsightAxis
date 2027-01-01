import ast
from pathlib import Path
import pandas as pd
import unittest

src=ast.parse(Path(__file__).with_name('forward.py').read_text())
exec(compile(ast.Module([n for n in src.body if isinstance(n,ast.FunctionDef) and n.name in ('due','once')],[]),'forward','exec'))
class Forward(unittest.TestCase):
    def test_grid(self):
        global day,entry
        for d in pd.date_range('2027-01-01','2027-12-31',tz='UTC'):
            day=str(d.date())
            entry=int(d.timestamp()//60)+1440
            for h in [1440,4320]:
                if due(h):
                    self.assertEqual(entry%h,0)
                    self.assertGreaterEqual(entry-60-h,int(d.replace(day=1).timestamp()//60))
                    self.assertLessEqual(entry+h,int((d+pd.offsets.MonthBegin()).timestamp()//60))
    def test_no_overwrite(self):
        import tempfile,hashlib
        once.__globals__['sha']=lambda x:hashlib.sha256(x).digest()
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'batch'
            once(p,b'first')
            with self.assertRaises(FileExistsError):once(p,b'second')
            self.assertEqual(p.read_bytes(),b'first')
if __name__=='__main__':unittest.main()
