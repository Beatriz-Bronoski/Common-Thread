import base64
import io
import zipfile
import pytest
from engine.template_upload import uploaded_template

def upload(name, data):
    return uploaded_template({'name': name, 'data': base64.b64encode(data).decode()})

def test_text_formats():
    assert upload('sample.md', b'## Decisions\nexample body\n## Next steps')[1] == ['Decisions', 'Next steps']
    assert upload('sample.txt', b'Decisions:\nNext steps:')[1] == ['Decisions', 'Next steps']

def test_docx_heading_styles():
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w') as z:
        z.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Decisions</w:t></w:r></w:p><w:p><w:r><w:t>Example body ignored</w:t></w:r></w:p></w:body></w:document>')
    assert upload('sample.docx', stream.getvalue())[1] == ['Decisions']

def pdf(text=None):
    from pypdf import PdfWriter
    from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
    w = PdfWriter(); p = w.add_blank_page(300, 300)
    if text:
        font = DictionaryObject({NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})
        p[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'): DictionaryObject({NameObject('/F1'): font})})
        stream = DecodedStreamObject(); stream.set_data(f'BT /F1 12 Tf 20 200 Td ({text}) Tj ET'.encode())
        p[NameObject('/Contents')] = stream
    out = io.BytesIO(); w.write(out); return out.getvalue()

def test_pdf_readable_and_scanned():
    assert upload('sample.pdf', pdf('Decisions'))[1] == ['Decisions']
    with pytest.raises(ValueError, match='OCR'):
        upload('scan.pdf', pdf())

@pytest.mark.parametrize('name,data', [('old.doc', b'hi'), ('bad.docx', b'bad'), ('bad.pdf', b'bad'), ('empty.txt', b''), ('large.txt', b'a'*2097153), ('many.txt', b'Heading\n'*0 + '\n'.join(f'Section {i}' for i in range(13)).encode())])
def test_invalid_files(name, data):
    with pytest.raises(ValueError): upload(name, data)
