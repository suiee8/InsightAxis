"""Build a portable, hash-checked Colab CPU notebook from reviewed sources."""
import base64, hashlib, json, sys, tempfile, zipfile, io
from pathlib import Path
here=Path(__file__).resolve().parent
name=sys.argv[1]
p=here/name
buf=io.BytesIO()
with zipfile.ZipFile(buf,'w') as z:
    for file in [p/(name+'.py'),p/'PLAN.md',*[here.parent/x for x in sys.argv[2:]]]:
        z.writestr(zipfile.ZipInfo(file.name),file.read_bytes(),compress_type=zipfile.ZIP_DEFLATED)
data=buf.getvalue()
digest=hashlib.sha256(data).hexdigest()
code=f"""import base64, hashlib, io, zipfile
phase6_bytes=base64.b64decode('{base64.b64encode(data).decode()}')
assert hashlib.sha256(phase6_bytes).hexdigest()=='{digest}'
phase6_env=dict(payload=phase6_bytes,cache_path=globals().get('dest'),__name__='__main__')
exec(zipfile.ZipFile(io.BytesIO(phase6_bytes)).read('{name}.py'),phase6_env)
"""
(Path(tempfile.gettempdir())/(name+'.txt')).write_text(code)
(p/(name+'.ipynb')).write_bytes(json.dumps(dict(nbformat=4,nbformat_minor=4,metadata=dict(kernelspec=dict(name='python3',display_name='Python 3')),cells=[dict(cell_type='code',source=code.splitlines(True),metadata={},execution_count=None,outputs=[])]),indent=1).encode())
print(digest)
