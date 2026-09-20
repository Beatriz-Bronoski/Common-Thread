import asyncio

from engine.doctor import main
from engine.settings import Settings


def test_doctor_with_no_keys_says_what_is_missing_and_fails(capsys):
    code = asyncio.run(main(Settings()))
    out = capsys.readouterr().out
    assert code == 1 and "MODEL_API_KEY is empty" in out and "OPENAI_API_KEY is empty" in out and "Fix the FAIL" in out
