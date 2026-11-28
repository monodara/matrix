
# %%
import kaggle_benchmarks as kbench
from pathlib import Path

# %%
@kbench.task(name="opus55-test")
def opus_test(llm):
    response = llm.prompt(
        "What is 17 * 23? Reply only with the integer."
    )

    result = str(response)

    print("========== MODEL RESPONSE ==========")
    print(result)

    Path("/kaggle/working/opus_response.txt").write_text(
        result,
        encoding="utf-8"
    )

    kbench.assertions.assert_in(
        "391",
        result,
        expectation="Correct multiplication result"
    )

# %%
opus_test.run(kbench.llm)
