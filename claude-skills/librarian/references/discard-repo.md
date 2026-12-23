# Sumar un repo a Descartados

Solo con la confirmación del usuario (paso 5 de `SKILL.md`).

```bash
# ids del repo y de sus listas actuales, más el de Descartados
gh api graphql -f query='{ viewer { lists(first: 50) { nodes { id name items(first: 100) { totalCount nodes { ... on Repository { id nameWithOwner } } } } } } }' \
  --jq '.data.viewer.lists.nodes[] | .id as $l | .name as $n | .items.nodes[] | "\($l)\t\($n)\t\(.id)\t\(.nameWithOwner)"'
# una vez por lista, con la sintaxis lists[]= (un array se arma repitiendo la clave)
gh api graphql -f query='mutation($item:ID!,$lists:[ID!]!){updateUserListsForItem(input:{itemId:$item,listIds:$lists}){clientMutationId}}' \
  -f item=<id repo> -f 'lists[]=<id lista 1>' -f 'lists[]=<id lista 2>' -f 'lists[]=<id Descartados>'
```

`listIds` reemplaza el conjunto completo: incluir **todas** las listas que ya
tenía, más Descartados. Si alguna lista leída tiene `totalCount` mayor a 100, el
repo podría estar en ella sin aparecer: pedir esa lista paginada antes de
escribir, porque la mutation le sacaría la lista que falte. Verificar después
leyendo las listas del repo.
