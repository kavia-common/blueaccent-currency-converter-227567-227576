#!/bin/bash
cd /home/kavia/workspace/code-generation/blueaccent-currency-converter-227567-227576/frontend_react_js
npm run build
EXIT_CODE=$?
if [ $EXIT_CODE -ne 0 ]; then
   exit 1
fi

