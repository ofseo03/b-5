"""명사 사전(src/domain/nounDictionary.ts)을 만든다.

출처: open-korean-text 2.1.0 (Apache License 2.0)의 명사 목록
  https://github.com/open-korean-text/open-korean-text
  일반명사(nouns), 개체명(entities), 지명(geolocations), 외래어(foreign), 신조어(slangs)만 쓴다.
  인명·욕설·위키백과 제목 목록은 넣지 않는다.

사용법 (backend 폴더에서):  python3 scripts/build-noun-dictionary.py
"""
import hashlib
import io
import pathlib
import re
import urllib.request
import zipfile

URL = 'https://repo1.maven.org/maven2/org/openkoreantext/open-korean-text/2.1.0/open-korean-text-2.1.0.jar'
SHA256 = '568fd66e85b849a18f838a9ff88b5e1c6c29b210fa36eb3b61865a736c7b3fe6'
LISTS = ['nouns', 'entities', 'geolocations', 'foreign', 'slangs']
OUT = pathlib.Path(__file__).resolve().parent.parent / 'src' / 'domain' / 'nounDictionary.ts'

data = urllib.request.urlopen(URL).read()
if hashlib.sha256(data).hexdigest() != SHA256:
    raise SystemExit('jar 체크섬이 다릅니다')
jar = zipfile.ZipFile(io.BytesIO(data))
words = set()
for name in LISTS:
    text = jar.read(f'org/openkoreantext/processor/util/noun/{name}.txt').decode('utf-8')
    words.update(w for w in (line.strip() for line in text.splitlines()) if re.fullmatch(r'[가-힣]{2,}', w))

OUT.write_text(
    '/**\n'
    ' * 명사 사전 (자동 생성: scripts/build-noun-dictionary.py — 직접 고치지 말 것).\n'
    ' *\n'
    ' * 출처: open-korean-text 2.1.0 명사 목록 (nouns, entities, geolocations, foreign, slangs)\n'
    ' *   https://github.com/open-korean-text/open-korean-text\n'
    ' *   Copyright 2014 Twitter, Inc. and open-korean-text contributors.\n'
    ' *   Licensed under the Apache License, Version 2.0: http://www.apache.org/licenses/LICENSE-2.0\n'
    ' *   한글 두 글자 이상인 단어만 남겼다.\n'
    ' */\n'
    f'const WORDS = `\n' + '\n'.join(sorted(words)) + '\n`;\n\n'
    f'/** 명사 {len(words)}개 */\n'
    'export const NOUN_DICTIONARY: ReadonlySet<string> = new Set(WORDS.split(\'\\n\').filter(Boolean));\n',
    encoding='utf-8',
)
print(f'{OUT}: {len(words)}개')
