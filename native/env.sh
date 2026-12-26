# Source only from native/ for the desktop and local ARM build.
if [ -x "$PWD/target/build-tools/cmake/data/bin/cmake" ]; then
  export CMAKE="$PWD/target/build-tools/cmake/data/bin/cmake"
fi
