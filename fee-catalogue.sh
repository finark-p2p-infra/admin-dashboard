#!/bin/sh
# Read only the currency resource from the locally installed Commons revision selected by Fee.
set -eu
fee=../fee-revenue-api
version=$(sed -n 's|.*<p2papp.version>\(.*\)</p2papp.version>.*|\1|p' "$fee/pom.xml")
case "$version" in ''|*[!a-zA-Z0-9.-]*) echo 'Invalid Fee Commons revision' >&2; exit 1 ;; esac
module=p2papp-spring-boot-starter
unzip -p "$fee/.p2papp/$module/$version/$module-$version.jar" com/p2papp/currency/supported-currencies.json
