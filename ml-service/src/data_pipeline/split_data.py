import pandas as pd
from src.config import RAW_PATH, TRAIN_PATH, TEST_PATH

# Load raw data
df = pd.read_csv(RAW_PATH)

# Sort by 'step' to maintain temporal order
df = df.sort_values("step")

# nameOrig and nameDest are unnecessary columns
df = df.drop(columns=["nameOrig", "nameDest"])

# 80% for training, 20% for testing
split_index = int(0.8 * len(df))

train_df = df.iloc[:split_index]
test_df = df.iloc[split_index:]

train_df.to_csv(TRAIN_PATH, index=False)
test_df.to_csv(TEST_PATH, index=False)

print("Train shape:", train_df.shape)
print("Test shape :", test_df.shape)

print("Fraud ratio in TRAIN:")
print(train_df["isFraud"].value_counts(normalize=True))

print("Fraud ratio in TEST:")
print(test_df["isFraud"].value_counts(normalize=True))
