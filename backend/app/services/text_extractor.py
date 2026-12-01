import logging
from pathlib import Path
import pypdf
from docx import Document as DocxDocument

logger = logging.getLogger(__name__)

def extract_text_from_pdf(file_path: str) -> str:
    """Extract text from a PDF file."""
    text = ""
    try:
        with open(file_path, 'rb') as file:
            pdf_reader = pypdf.PdfReader(file)
            page_count = len(pdf_reader.pages)
            for page in pdf_reader.pages:
                text += page.extract_text() + "\n"
        logger.info(
            "PDF text extraction complete",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'extract_pdf',
                'file_path': file_path, 'pages': page_count, 'chars': len(text)
            }}
        )
    except Exception as e:
        logger.error(
            f"PDF text extraction failed: {str(e)}",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'extract_pdf_error',
                'file_path': file_path, 'error': str(e)
            }},
            exc_info=True
        )
        raise Exception(f"Error extracting text from PDF: {str(e)}")
    return text

def extract_text_from_docx(file_path: str) -> str:
    """Extract text from a DOCX file."""
    try:
        doc = DocxDocument(file_path)
        text = ""
        for paragraph in doc.paragraphs:
            text += paragraph.text + "\n"
        logger.info(
            "DOCX text extraction complete",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'extract_docx',
                'file_path': file_path, 'chars': len(text)
            }}
        )
    except Exception as e:
        logger.error(
            f"DOCX text extraction failed: {str(e)}",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'extract_docx_error',
                'file_path': file_path, 'error': str(e)
            }},
            exc_info=True
        )
        raise Exception(f"Error extracting text from DOCX: {str(e)}")
    return text

def extract_text_from_txt(file_path: str) -> str:
    """Extract text from a TXT file."""
    try:
        with open(file_path, 'r', encoding='utf-8') as file:
            text = file.read()
    except UnicodeDecodeError:
        # Try with different encoding if UTF-8 fails
        logger.warning(
            "TXT not UTF-8, retrying with latin-1",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'extract_txt_encoding_fallback',
                'file_path': file_path
            }}
        )
        with open(file_path, 'r', encoding='latin-1') as file:
            text = file.read()
    except Exception as e:
        logger.error(
            f"TXT text extraction failed: {str(e)}",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'extract_txt_error',
                'file_path': file_path, 'error': str(e)
            }},
            exc_info=True
        )
        raise Exception(f"Error extracting text from TXT: {str(e)}")
    logger.info(
        "TXT text extraction complete",
        extra={'extra_fields': {
            'component': 'text_extractor', 'event': 'extract_txt',
            'file_path': file_path, 'chars': len(text)
        }}
    )
    return text

def extract_text(file_path: str) -> str:
    """Extract text from a file based on its extension."""
    file_path = Path(file_path)
    extension = file_path.suffix.lower()

    logger.info(
        "Dispatching text extraction",
        extra={'extra_fields': {
            'component': 'text_extractor', 'event': 'dispatch',
            'file_path': str(file_path), 'extension': extension
        }}
    )

    if extension == ".pdf":
        return extract_text_from_pdf(str(file_path))
    elif extension == ".docx":
        return extract_text_from_docx(str(file_path))
    elif extension == ".txt":
        return extract_text_from_txt(str(file_path))
    else:
        logger.error(
            f"Unsupported file type: {extension}",
            extra={'extra_fields': {
                'component': 'text_extractor', 'event': 'unsupported_type',
                'file_path': str(file_path), 'extension': extension
            }}
        )
        raise ValueError(f"Unsupported file type: {extension}")
