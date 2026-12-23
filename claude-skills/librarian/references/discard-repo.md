# Sumar un repo a Descartados

Solo con la confirmación del usuario (paso 5 de `SKILL.md`).

```bash
# listas actuales del repo, leídas en el momento, y su id
T=$(bash <carpeta-base-de-la-skill>/scripts/library.sh)
grep -iF '<owner/repo>' "$T/lists.tsv"   # repo, lista: puede traer nombres parecidos
cat "$T/list-ids.tsv"                    # id, lista, total: también Descartados, aunque esté vacía
gh repo view <owner/repo> --json id --jq .id
# una vez por lista, con la sintaxis lists[]= (un array se arma repitiendo la clave)
gh api graphql -f query='mutation($item:ID!,$lists:[ID!]!){updateUserListsForItem(input:{itemId:$item,listIds:$lists}){clientMutationId}}' \
  -f item=<id repo> -f 'lists[]=<id lista 1>' -f 'lists[]=<id lista 2>' -f 'lists[]=<id Descartados>'
```

`listIds` reemplaza el conjunto completo: incluir **todas** las listas que ya
tenía, más Descartados. Si `library.sh` falla, no escribir: con listas a medias la
mutation sacaría al repo de las que falten. Verificar después corriéndolo de
nuevo y mirando las listas del repo.
