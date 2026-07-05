# Conquista Controle de Comissionamento

App local para controlar pagamentos semanais e mensais de comissões com SQLite, busca rápida por parceiro/CNPJ e anexos de NF.

## Como rodar

```powershell
python server.py
```

Abra `http://127.0.0.1:8787`.

## Dados locais

- Banco: `data/comissoes.sqlite3`
- Anexos: `uploads/`
- Logo e interface: `static/`

Para reimportar a planilha original, rode:

```powershell
python scripts/import_excel.py "C:\Users\bruno\Downloads\Conquista Controle de Comissionamento.xlsx"
```
