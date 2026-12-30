# RAG_project-

A Python Retrieval-Augmented Generation (RAG) workspace organized with a clean, modular repository structure.

> **Previous note from `origin/main`:** ISON - A Platform where I will practice my Python with two YouTube videos in it, a compiler, plus chat.

## Project Structure

```text
RAG_project-/
├── data/
│   ├── raw/            # Source documents (ignored by git)
│   └── processed/      # Chunked / cleaned artifacts (ignored by git)
├── notebooks/          # Experimentation and Colab notebooks
├── src/
│   ├── ingestion/      # Document loading, chunking, and embedding
│   ├── retrieval/      # Vector store and retriever logic
│   └── generation/     # Prompting and LLM response generation
├── tests/              # Unit and integration tests
├── .env.example        # Template for local environment variables
├── .gitignore          # Files and folders excluded from git
├── requirements.txt    # Python dependencies
└── README.md
```

## Setup

1. **Create and activate a virtual environment**

   ```powershell
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   ```

2. **Install dependencies**

   ```powershell
   pip install -r requirements.txt
   ```

   Uncomment the RAG/LLM packages you want to use in `requirements.txt` before installing them.

3. **Configure environment variables**

   ```powershell
   Copy-Item .env.example .env
   ```

   Add your API keys to `.env` (it is already ignored by `.gitignore`).

## Git Notes

- Previous files (`Pipeline_1.py`, `RAG.ipynb`, `API.env`, `trial.gitignore`) remain recoverable in git history if you ever need to reference them.
- Never commit `.env`, `API.env`, `venv/`, or raw datasets under `data/raw/`.
