"""Bounded extraction of section labels from user-supplied templates."""
import base64
import io
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

MAX_FILE = 2 * 1024 * 1024

def uploaded_template(file):
    if not isinstance(file, dict) or not isinstance(file.get('name'), str):
        raise ValueError('Attach a PDF, DOCX, Markdown or TXT template.')
    name = Path(file['name']).name
    ext = Path(name).suffix.lower()
    if ext not in ('.pdf', '.docx', '.md', '.txt'):
        raise ValueError('Supported templates: PDF, DOCX, Markdown and TXT. Save legacy DOC files as DOCX.')
    try:
        data = base64.b64decode(file.get('data', ''), validate=True)
    except Exception:
        raise ValueError('The uploaded file could not be read.')
    if not data or len(data) > MAX_FILE:
        raise ValueError('Choose a nonempty template up to 2 MB.')
    try:
        if ext == '.pdf':
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted or len(reader.pages) > 20:
                raise ValueError('Use an unencrypted PDF with at most 20 pages.')
            parts = []
            for page in reader.pages:
                contents = page.get_contents()
                if contents and len(contents.get_data()) > 2_000_000:
                    raise ValueError('This PDF is too complex. Export a simpler template.')
                parts.append(page.extract_text() or '')
            text = '\n'.join(parts)
        elif ext == '.docx':
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                if len(archive.infolist()) > 1000 or sum(x.file_size for x in archive.infolist()) > 10_000_000:
                    raise ValueError('This DOCX is too large when expanded.')
                xml = archive.read('word/document.xml')
                if b'<!DOCTYPE' in xml or b'<!ENTITY' in xml:
                    raise ValueError('Unsupported Word document XML.')
                root = ElementTree.fromstring(xml)
                ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
                paragraphs = root.findall('.//w:p', ns)
                lines, headings = [], []
                for p in paragraphs:
                    line = ''.join(p.itertext()).strip()
                    style = p.find('w:pPr/w:pStyle', ns)
                    if line:
                        lines.append(line)
                        if style is not None and 'heading' in next(iter(style.attrib.values()), '').lower():
                            headings.append(line)
                text = '\n'.join(headings or lines)
        else:
            text = data.decode('utf-8-sig')
    except ValueError:
        raise
    except Exception:
        raise ValueError('Unable to read this file. Upload a valid PDF, DOCX, Markdown or UTF-8 TXT file.')
    if not text.strip():
        raise ValueError('No readable text found. Scanned PDFs need OCR; upload a text-based template instead.')
    if len(text) > 50_000:
        raise ValueError('Use a shorter template with at most 50,000 characters.')
    headings = re.findall(r'^#{1,6}\s+(.+)$', text, re.M)
    sections = list(dict.fromkeys(x.strip().rstrip(':') for x in (headings or text.splitlines()) if x.strip()))
    if not 1 <= len(sections) <= 12 or any(len(x) > 100 for x in sections):
        raise ValueError('Use a template containing 1–12 short section headings (up to 100 characters each). For Word, use Heading styles; for Markdown, use # headings.')
    return name[:100], sections
