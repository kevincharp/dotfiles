#!/usr/bin/env bash
# Arma la biblioteca de estrellas de GitHub con sus listas, sin los Descartados.
# Imprime la ruta de la carpeta temporal; el resultado queda en <carpeta>/library.tsv,
# y para descartar un repo, list-ids.tsv (id, lista, total) y lists.tsv (repo, lista).
# Vive en un script (y no en SKILL.md) porque Claude Code reemplaza $1, $2... del
# texto de una skill por los argumentos con que se la invoca y rompería el awk.
set -euo pipefail

T=$(mktemp -d)

# GitHub a veces responde HTML en vez de JSON: se reintenta, y cada intento pisa
# el archivo para no dejar una página a medias.
fetch() {
  local out="$1" attempt
  shift
  for attempt in 1 2 3; do
    gh api graphql --paginate "$@" > "$out" && return 0
    sleep "$attempt"
  done
  echo "library.sh: GitHub no respondió bien después de 3 intentos" >&2
  return 1
}

fetch "$T/stars.raw" -f query='query($endCursor:String){viewer{starredRepositories(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{nameWithOwner description pushedAt isArchived primaryLanguage{name} repositoryTopics(first:5){nodes{topic{name}}}}}}}' \
  --jq '.data.viewer.starredRepositories.nodes[]|[.nameWithOwner,(.primaryLanguage.name//"-"),.pushedAt[:10],(if .isArchived then "archivado" else "-" end),([.repositoryTopics.nodes[].topic.name]|join(",")),((.description//"-")|gsub("[\\t\\n\\r]";" ")|.[:140])]|@tsv'
LC_ALL=C sort "$T/stars.raw" > "$T/stars.tsv"

# Una fila L (id, lista, total) por lista y una R (repo, lista, id) por cada uno de sus primeros 100.
fetch "$T/lists.raw" -f query='query($endCursor:String){viewer{lists(first:50,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{id name items(first:100){totalCount nodes{... on Repository{nameWithOwner}}}}}}}' \
  --jq '.data.viewer.lists.nodes[]|.name as $l|.id as $id|["L",$id,$l,.items.totalCount],(.items.nodes[]|["R",.nameWithOwner,$l,$id])|@tsv'
awk -F'\t' -v OFS='\t' '$1=="L"{print $2,$3,$4}' "$T/lists.raw" > "$T/list-ids.tsv"
awk -F'\t' -v OFS='\t' '$1=="L"&&$4>100{big[$2]=1} $1=="R"&&!($4 in big){print $2,$3}' "$T/lists.raw" > "$T/lists.tsv"

# Las de más de 100 se piden enteras, aparte: --paginate sigue un solo cursor.
while IFS=$'\t' read -r id name total; do
  [ "$total" -gt 100 ] || continue
  fetch "$T/list.raw" -f id="$id" -f query='query($id:ID!,$endCursor:String){node(id:$id){... on UserList{items(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{... on Repository{nameWithOwner}}}}}}' \
    --jq '.data.node.items.nodes[].nameWithOwner' </dev/null
  awk -v l="$name" '{print $0 "\t" l}' "$T/list.raw" >> "$T/lists.tsv"
done < "$T/list-ids.tsv"

awk -F'\t' '{a[$1]=a[$1] (a[$1]?"; ":"") $2} END{for(k in a) print k"\t"a[k]}' "$T/lists.tsv" \
  | LC_ALL=C sort > "$T/by-repo.tsv"

LC_ALL=C join -t$'\t' -a1 "$T/stars.tsv" "$T/by-repo.tsv" \
  | awk -F'\t' 'NF<7 || $7 !~ /Descartados/' > "$T/library.tsv"

echo "$T"
